import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import {
  CheckInButton,
  FlatRow,
  PanelBody,
  PanelEmpty,
  PersonAvatar,
  Stack,
  TightStack,
  UndoButton,
  Who,
} from 'src/components/check-in/CheckInPanel.styles'
import { ResultSkeleton } from 'src/components/check-in/ResultSkeleton'
import { useCheckInCopy } from 'src/components/check-in/useCheckInCopy'
import { AlertIcon, CheckIcon, QrIcon, StudentIcon } from 'src/components/icons/icons'
import { Enter } from 'src/components/motion/Enter'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { Notice } from 'src/components/Notice'
import { StateIcon } from 'src/components/StateIcon'
import { StatusBadge } from 'src/components/StatusBadge'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { initials } from 'src/utils/initials'

import { entryClock, noteText } from './entries.format'
import { EntryChoice } from './EntryChoice'

import type { EntryDesk, ShownEntry } from './useEntryDesk'
import type { EntryRowDto, EntryViewDto } from 'src/api/model'

const { checkIn: ck } = mockupTokens

// Mockup .bk-ic on the success tint: the entry has been taken.
const EnteredIcon = styled(StateIcon)(({ theme }) => ({
  backgroundColor: theme.vars.palette.successSoft,
  color: theme.vars.palette.success.main,
}))

const PanelFocus = styled('div')({ outline: 'none' })

// The button just pressed goes with its state. Focus left on the page would leave Esc and the next Tab with nowhere to
// go, and a sheet that doesn't close on Esc.
const holdFocus = (node: HTMLDivElement | null) => {
  if (node && document.activeElement === document.body) node.focus({ preventScroll: true })
}

type StateProps = { shown: ShownEntry; desk: EntryDesk }

const fullName = ({ firstName, lastName }: EntryViewDto) => `${firstName} ${lastName}`

const ViaBadge = ({ via }: { via: ShownEntry['via'] }) => {
  const { t } = useTranslation()
  return (
    <div>
      {via === 'scan' ? (
        <StatusBadge tone="accent">
          <QrIcon />
          {t('checkIn.panel.scanned')}
        </StatusBadge>
      ) : (
        <StatusBadge tone="neutral">{t('checkIn.panel.manual')}</StatusBadge>
      )}
    </div>
  )
}

const Person = ({ view }: { view: EntryViewDto }) => (
  <Who>
    <PersonAvatar aria-hidden>{initials(view.firstName, view.lastName)}</PersonAvatar>
    <Typography variant="h2" component="p" className="grow">
      {fullName(view)}
    </Typography>
  </Who>
)

const Blocked = () => {
  const { t } = useTranslation()
  return (
    <Notice tone="caution" role="alert">
      <AlertIcon />
      <span>{t('entries.panel.blocked')}</span>
    </Notice>
  )
}

const Notes = ({ view }: { view: EntryViewDto }) => {
  const copy = useCheckInCopy()
  return view.notes.map((note) => (
    <FlatRow key={`${note.kind}|${note.groupName}`}>
      <StudentIcon />
      <Typography variant="subtitle1" className="grow tnum">
        {noteText(note, copy)}
      </Typography>
      {note.kind === 'document_valid' && (
        <StatusBadge tone="done" aria-label={copy.t('checkIn.panel.done')}>
          <CheckIcon />
        </StatusBadge>
      )}
    </FlatRow>
  ))
}

const Left = ({ entry, from }: { entry: EntryRowDto; from: number }) => {
  const { t } = useTranslation()
  const { remaining, granted } = entry
  if (remaining === null || granted === null) return null
  return (
    <Typography variant="figure" aria-live="polite">
      <NumberGlide
        value={remaining}
        from={from}
        format={(value) => t('entries.panel.left', { remaining: value, granted })}
      />
    </Typography>
  )
}

const Entered = ({ shown, desk, entry }: StateProps & { entry: EntryRowDto }) => {
  const copy = useCheckInCopy()
  const { t } = copy
  const { view, via, undoRefused } = shown
  const { membershipName, passName, activityName, remaining } = entry
  const endsOn = view.options.find(({ kind, name }) => kind === 'membership' && name === membershipName)?.validUntil
  const taken =
    membershipName === null
      ? t('entries.panel.taken', { pass: passName, activity: activityName })
      : endsOn
        ? t('entries.panel.membership', { name: membershipName, date: copy.date(endsOn) })
        : membershipName
  return (
    <PanelBody>
      {!undoRefused && <ViaBadge via={via} />}
      <Who>
        <EnteredIcon>
          <CheckIcon />
        </EnteredIcon>
        <div className="grow">
          <Typography variant="h2" component="p">
            {fullName(view)}
          </Typography>
          <Typography variant="caption" component="p" className="tnum">
            {taken}
          </Typography>
        </div>
      </Who>
      <Left entry={entry} from={(remaining ?? 0) + 1} />
      <Notes view={view} />
      {undoRefused ? (
        <Typography variant="caption" component="p" role="alert">
          {t('entries.panel.undoRefused')}
        </Typography>
      ) : (
        entry.undoable && (
          <UndoButton
            variant="text"
            loading={desk.undoingId === entry.id}
            onClick={() => {
              desk.undo(entry)
            }}
          >
            {t('entries.panel.undo')}
          </UndoButton>
        )
      )}
    </PanelBody>
  )
}

const Choose = ({ shown, desk }: StateProps) => {
  const { view, via } = shown
  return (
    <PanelBody>
      <ViaBadge via={via} />
      <Person view={view} />
      {view.blocked && <Blocked />}
      <Notes view={view} />
      <EntryChoice options={view.options} pending={desk.taking} onTake={desk.take} />
    </PanelBody>
  )
}

const AlreadyToday = ({ shown, desk }: StateProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const { view, via } = shown
  return (
    <PanelBody>
      <ViaBadge via={via} />
      <Person view={view} />
      {view.blocked && <Blocked />}
      {view.lastEntryAt !== null && (
        <Typography variant="subtitle1" className="tnum">
          {t('entries.panel.already', { time: entryClock(view.lastEntryAt, timezone) })}
        </Typography>
      )}
      <Stack>
        <EntryChoice another options={view.options} pending={desk.taking} onTake={desk.take} />
        <Button variant="text" fullWidth onClick={desk.clear}>
          {t('entries.panel.close')}
        </Button>
      </Stack>
    </PanelBody>
  )
}

const NothingToTake = ({ shown, desk }: StateProps) => {
  const copy = useCheckInCopy()
  const { t } = copy
  const { view, via } = shown
  return (
    <PanelBody>
      <ViaBadge via={via} />
      <Person view={view} />
      {view.blocked && <Blocked />}
      <TightStack>
        <Typography variant="subtitle1">{t('entries.panel.nothing')}</Typography>
        {view.endedPassName !== null && view.endedOn !== null && (
          <Typography variant="caption" component="p" className="tnum">
            {t('entries.panel.ended', { pass: view.endedPassName, date: copy.date(view.endedOn) })}
          </Typography>
        )}
      </TightStack>
      <CheckInButton
        loading={desk.settlingSale}
        onClick={() => {
          desk.sell(view)
        }}
      >
        {t('entries.panel.sell')}
      </CheckInButton>
    </PanelBody>
  )
}

const Undone = ({ view }: { view: EntryViewDto }) => {
  const { t } = useTranslation()
  return (
    <PanelBody>
      <Person view={view} />
      <Typography variant="subtitle1" role="status">
        {t('entries.panel.undone')}
      </Typography>
      {view.entry && <Left entry={view.entry} from={(view.entry.remaining ?? 0) - 1} />}
    </PanelBody>
  )
}

const Shown = ({ shown, desk }: StateProps) => {
  const { view } = shown
  if (view.outcome === 'undone') return <Undone view={view} />
  if (view.outcome === 'entered' && view.entry) return <Entered shown={shown} desk={desk} entry={view.entry} />
  if (view.outcome === 'already_today') return <AlreadyToday shown={shown} desk={desk} />
  if (view.outcome === 'nothing') return <NothingToTake shown={shown} desk={desk} />
  return <Choose shown={shown} desk={desk} />
}

// G-CM9 to G-CM12: the result of a scan or a pick. While a read is under way nothing of the person before stays on
// screen, so a press can only ever act on the person the panel names.
export const EntryPanel = ({ desk }: { desk: EntryDesk }) => {
  const { t } = useTranslation()
  const { result } = desk
  const { showLoader } = useLoaderVisibility(result.kind === 'loading')
  if (showLoader) return <ResultSkeleton label={t('entries.panel.loading')} />
  if (result.kind === 'loading') return <PanelBody aria-busy="true" />
  if (result.kind === 'view')
    return (
      <PanelFocus key={`${result.view.customerProfileId}|${result.view.outcome}`} ref={holdFocus} tabIndex={-1}>
        <Enter>
          <Shown shown={result} desk={desk} />
        </Enter>
      </PanelFocus>
    )
  if (result.kind === 'unknown')
    return (
      <PanelEmpty paddingY={ck.refusalPaddingY} role="alert">
        <StateIcon warn>
          <AlertIcon />
        </StateIcon>
        <Typography variant="subtitle1">{t('entries.panel.unknown')}</Typography>
        <Typography variant="caption" component="p">
          {t('checkIn.unknown.body')}
        </Typography>
      </PanelEmpty>
    )
  return (
    <PanelEmpty paddingY={ck.emptyPaddingY}>
      <StateIcon>
        <QrIcon />
      </StateIcon>
      <Typography variant="subtitle1">{t('entries.panel.idle')}</Typography>
    </PanelEmpty>
  )
}
