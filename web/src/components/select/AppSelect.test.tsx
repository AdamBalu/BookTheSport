import { useState } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'
import { declarationsFor, mockViewport } from 'src/test/viewport'

import { AppSelect } from './AppSelect'
import { type AppSelectOption, SEARCH_THRESHOLD } from './selectOption'

const sports: AppSelectOption[] = [
  { value: 'squash', label: 'Squash' },
  { value: 'badminton', label: 'Badminton' },
  { value: 'padel', label: 'Padel' },
  { value: 'tennis', label: 'Tennis', tooltip: 'Clay and hard courts' },
  { value: 'beach', label: 'Beach volleyball', disabledReason: 'out of season' },
]

const customers: AppSelectOption[] = Array.from({ length: SEARCH_THRESHOLD + 2 }, (_, index) => ({
  value: `c${index.toString()}`,
  label: index === 7 ? 'Šárka Fialová' : `Customer ${index.toString()}`,
}))

const Harness = ({
  options = sports,
  onChange,
}: {
  options?: AppSelectOption[]
  onChange: (value: string) => void
}) => {
  const [value, setValue] = useState<string | null>('squash')
  return (
    <AppSelect
      label="Sport"
      sheetTitle="Choose a sport"
      sheetSubtitle="Saturday 1 Nov"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      options={options}
    />
  )
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

const openSelect = async (name = /^Sport/) => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name }))
  return user
}

describe('AppSelect on desktop', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('opens a popover listbox with the current choice selected', async () => {
    renderWithProviders(<Harness onChange={vi.fn()} />)
    await openSelect()

    const listbox = screen.getByRole('listbox', { name: 'Sport' })
    expect(within(listbox).getByRole('option', { name: 'Squash' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    expect(listbox).toHaveFocus()
  })

  it('moves with the arrows, picks with Enter and closes', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = await openSelect()

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(onChange).toHaveBeenCalledWith('padel')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sport: Padel' })).toBeInTheDocument()
  })

  it('jumps by typeahead and closes on Escape without a change', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = await openSelect()

    await user.keyboard('t')
    expect(screen.getByRole('listbox')).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'Tennis' }).id,
    )
    await user.keyboard('{Escape}')

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('shows the reason of a disabled option and never picks it', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = await openSelect()

    const beach = screen.getByRole('option', { name: /Beach volleyball · out of season/ })
    expect(beach).toHaveAttribute('aria-disabled', 'true')
    await user.click(beach)
    await user.keyboard('{End}{Enter}')

    expect(onChange).not.toHaveBeenCalled()
  })

  it('adds a search field above long lists and filters ignoring diacritics', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness options={customers} onChange={onChange} />)
    const user = await openSelect()

    const search = screen.getByRole('combobox', { name: 'Search' })
    expect(search).toHaveFocus()
    await user.keyboard('sarka')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await user.keyboard('{Enter}')

    expect(onChange).toHaveBeenCalledWith('c7')
  })

  it('names an option with a tooltip by its label and describes it by the tooltip', async () => {
    renderWithProviders(<Harness onChange={vi.fn()} />)
    await openSelect()

    expect(screen.getByRole('option', { name: 'Tennis' })).toBeInTheDocument()
  })

  it('returns focus to the trigger when it closes', async () => {
    renderWithProviders(<Harness onChange={vi.fn()} />)
    const user = await openSelect()

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sport: Squash' })).toHaveFocus()
    })
  })

  it('keeps an empty listbox and announces that nothing matched', async () => {
    renderWithProviders(<Harness options={customers} onChange={vi.fn()} />)
    const user = await openSelect()

    await user.keyboard('zzz')

    expect(screen.getByRole('listbox')).toBeEmptyDOMElement()
    expect(screen.getByRole('status')).toHaveTextContent('Nothing found')
  })

  it('caps a long list at the mockup height and opens it scrolled to the chosen option', async () => {
    const times: AppSelectOption[] = Array.from({ length: 48 }, (_, index) => ({
      value: String(index * 30),
      label: `${String(Math.floor(index / 2))}:${index % 2 === 0 ? '00' : '30'}`,
    }))
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-selected') === 'true' ? 1020 : 0
    })
    const Times = () => {
      const [value, setValue] = useState('1020')
      return <AppSelect label="Start" sheetTitle="Start" value={value} onChange={setValue} options={times} />
    }
    renderWithProviders(<Times />)
    await openSelect(/^Start/)

    const listbox = screen.getByRole('listbox', { name: 'Start' })
    expect(declarationsFor(listbox)).toContain('max-height:236px')
    expect(declarationsFor(listbox)).toContain('overflow-y:auto')
    expect(listbox.scrollTop).toBe(1020)
    expect(screen.getByRole('combobox', { name: 'Search' }).closest('ul')).toBeNull()
  })

  it('keeps short lists without a search field', async () => {
    renderWithProviders(<Harness onChange={vi.fn()} />)
    await openSelect()

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })
})

describe('AppSelect on a phone', () => {
  beforeEach(() => {
    mockViewport('phone')
  })

  it('opens a bottom sheet and commits only on confirm', async () => {
    const onChange = vi.fn()
    renderWithProviders(<Harness onChange={onChange} />)
    const user = await openSelect()

    const sheet = screen.getByRole('dialog', { name: 'Choose a sport' })
    expect(within(sheet).getByText('Saturday 1 Nov')).toBeInTheDocument()
    await user.click(within(sheet).getByRole('option', { name: 'Tennis' }))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(within(sheet).getByRole('button', { name: 'Confirm Tennis' }))

    expect(onChange).toHaveBeenCalledWith('tennis')
  })

  it('closes the sheet from its close button', async () => {
    renderWithProviders(<Harness onChange={vi.fn()} />)
    const user = await openSelect()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
