import { expect, type Page, test } from '@playwright/test'

import { centreFingerprint, psql } from '../support/db.ts'
import { type PlatformApi, platformApi, signInPlatform, uniqueSlug } from '../support/platform.ts'

// PLT-3 / XC-6: export and restore of one centre from the platform console on the real stack
// (docs/superpowers/specs/2026-10-30-platform-administration-design.md §6, §7, §9 RestoreDialog; screen-platform-centres
// state 3). Each test works on a centre it creates itself (never jih or sever) and leaves it suspended, the dev data
// convention. Sever is the bystander whose rows must not change (isolation, design §12).

const SEVER_ID = 'a1b2c3d4-0000-4000-8000-000000000002'
const JOB_TIMEOUT = 60_000

const centreRow = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name })

const waitForSnapshot = async (api: PlatformApi, centreId: string, kind: string) => {
  await expect
    .poll(async () => (await api.snapshots(centreId)).filter((s) => s.kind === kind).map((s) => s.status), {
      message: `a ready ${kind} snapshot`,
      timeout: JOB_TIMEOUT,
    })
    .toContain('ready')
}

const waitForRestore = async (api: PlatformApi, restoreId: string) => {
  await expect
    .poll(async () => (await api.restore(restoreId)).status, { message: 'the restore ends', timeout: JOB_TIMEOUT })
    .not.toBe('running')
  return api.restore(restoreId)
}

test.describe('single-centre export and restore (PLT-3, XC-6)', () => {
  test('exports a centre, suspends it, restores it from the dialog; sever is untouched', async ({ page, request }) => {
    test.setTimeout(180_000)
    const api = await platformApi(request)
    const slug = uniqueSlug('qe-snap')
    const centre = await api.create(slug)
    const severBefore = centreFingerprint(SEVER_ID)

    await signInPlatform(page)
    const row = centreRow(page, centre.name)
    await expect(row).toBeVisible()

    // Export from the ⋯ menu: toast, then a ready manual snapshot.
    await row.getByRole('button', { name: `Další akce: ${centre.name}` }).click()
    await page.getByRole('menuitem', { name: 'Exportovat data' }).click()
    await expect(page.getByText('Export spuštěn')).toBeVisible()
    await waitForSnapshot(api, centre.id, 'manual')

    // Change the centre after the export (its name, straight in the database), so the restore has something to undo.
    const changed = `${centre.name} (změněno)`
    psql(`UPDATE centre SET name = '${changed}' WHERE id = '${centre.id}';`)

    // Restore needs a suspended centre: the item is disabled with the hint until then.
    await page.reload()
    const changedRow = centreRow(page, changed)
    await changedRow.getByRole('button', { name: `Další akce: ${changed}` }).click()
    await expect(page.getByRole('menuitem', { name: /Obnovit ze zálohy/ })).toBeDisabled()
    await page.keyboard.press('Escape')
    await changedRow.getByRole('button', { name: 'Pozastavit' }).click()
    await expect(changedRow.getByText('Pozastaveno', { exact: true })).toBeVisible()

    await changedRow.getByRole('button', { name: `Další akce: ${changed}` }).click()
    await page.getByRole('menuitem', { name: 'Obnovit ze zálohy' }).click()
    const dialog = page.getByRole('dialog', { name: `Obnovit ze zálohy · ${changed}` })
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveCSS('width', '560px')
    await expect(dialog.getByText(/^Data centra se nahradí stavem ze zvolené zálohy\./)).toBeVisible()
    await expect(dialog.getByText(/^Centrum zůstane pozastavené\./)).toBeVisible()
    // The ready backup, newest preselected: "d. m. yyyy · hh:mm" and "Ruční export · <size> MB".
    const backup = dialog.getByRole('radio', { name: /Ruční export/ })
    await expect(backup).toBeChecked()
    await expect(dialog.getByText(/^\d{1,2}\. \d{1,2}\. \d{4} · \d{2}:\d{2}$/)).toBeVisible()
    await expect(dialog.getByText(/^Ruční export · \d+(,\d)? MB$/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Obnovit data' }).click()
    await expect(page.getByText(`Data centra ${changed} jsou obnovená. Centrum zůstává pozastavené.`)).toBeVisible({
      timeout: JOB_TIMEOUT,
    })
    await expect(dialog).toHaveCount(0)

    // The exported state is back (the name), still suspended; a pre-restore backup of the replaced state exists.
    await expect(centreRow(page, centre.name).getByText('Pozastaveno', { exact: true })).toBeVisible()
    await expect(centreRow(page, changed)).toHaveCount(0)
    const restored = await api.centre(slug)
    expect(restored).toMatchObject({ name: centre.name, status: 'suspended' })
    await waitForSnapshot(api, centre.id, 'pre_restore')

    // Isolation: every sever row (count + checksum per tenant table, and the centre row) is unchanged.
    expect(centreFingerprint(SEVER_ID)).toBe(severBefore)
  })

  test('a running restore refuses a second restore and a reactivation with 409 DATA_JOB_RUNNING', async ({
    request,
  }) => {
    test.setTimeout(180_000)
    const api = await platformApi(request)
    const centre = await api.create(uniqueSlug('qe-snap'))
    expect((await api.send('POST', `/platform/centres/${centre.id}/snapshots`)).status()).toBe(202)
    await waitForSnapshot(api, centre.id, 'manual')
    const [snapshot] = await api.snapshots(centre.id)
    await api.setStatus(centre.id, 'suspend')

    // Two restores at once (a double click, Review Focus 3): exactly one is accepted.
    const body = { snapshotId: snapshot?.id }
    const answers = await Promise.all([
      api.send('POST', '/platform/restores', body),
      api.send('POST', '/platform/restores', body),
    ])
    expect(answers.map((a) => a.status()).sort()).toEqual([202, 409])
    const refused = answers.find((a) => a.status() === 409)
    expect(((await refused?.json()) as { code: string }).code).toBe('DATA_JOB_RUNNING')
    const accepted = (await answers.find((a) => a.status() === 202)?.json()) as { id: string }

    // While it runs, a reactivation is refused (design §6; T5 review).
    const reactivate = await api.send('POST', `/platform/centres/${centre.id}/reactivate`)
    const stillRunning = (await api.restore(accepted.id)).status === 'running'
    expect(stillRunning, 'the restore still ran when the reactivation arrived').toBe(true)
    expect(reactivate.status()).toBe(409)
    expect(((await reactivate.json()) as { code: string }).code).toBe('DATA_JOB_RUNNING')

    const outcome = await waitForRestore(api, accepted.id)
    expect(outcome).toMatchObject({ status: 'completed', failureCode: null })
    expect(await api.centre(centre.slug)).toMatchObject({ status: 'suspended' })
  })
})
