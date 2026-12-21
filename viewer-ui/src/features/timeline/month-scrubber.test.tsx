import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { MonthTarget } from '@/features/timeline/model/timeline'
import { MonthScrubber } from '@/features/timeline/month-scrubber'

const MONTHS: readonly MonthTarget[] = [
  { key: '2026-11', label: 'November 2026', year: '2026', count: 1200, firstPostIndex: 1 },
  { key: '2026-01', label: 'January 2026', year: '2026', count: 2, firstPostIndex: 1202 },
  { key: '2021-03', label: 'March 2021', year: '2021', count: 3, firstPostIndex: 1205 },
  { key: '2019-01', label: 'January 2019', year: '2019', count: 1, firstPostIndex: 1209 },
]

function props() {
  return {
    month: MONTHS[2]!,
    months: MONTHS,
    currentKey: '2021-03',
    disabled: false,
    onMonth: vi.fn(),
  }
}

function openMenu() {
  const button = screen.getByRole('button', { name: /Jump to month/ })
  fireEvent.keyDown(button, { key: 'Enter' })
  return screen.getByRole('menu', { name: 'Jump to month' })
}

describe('MonthScrubber', () => {
  it.each(['newest', 'oldest'])(
    'offers only available months with years and counts in %s order',
    (order) => {
      const months = order === 'newest' ? MONTHS : MONTHS.toReversed()
      render(<MonthScrubber {...props()} months={months} />)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(screen.getByRole('button')).toHaveAccessibleName('Jump to month, March 2021 (3)')
      const menu = openMenu()
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.dataset.targetMonth),
      ).toEqual(months.map(({ key }) => key))
      expect(within(menu).getByRole('menuitem', { name: 'November 2026 (1,200)' })).toBeVisible()
      expect(within(menu).getByRole('menuitem', { current: true })).toHaveFocus()
      const groups = within(menu).getAllByRole('group')
      expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
        ...new Set(months.map(({ year }) => year)),
      ])
      for (const year of ['2026', '2019']) {
        const group = within(menu).getByRole('group', { name: year })
        expect(within(group).getByText(year)).toBeVisible()
        const january = within(group).getByRole('menuitem', { name: new RegExp(`January ${year}`) })
        expect(january).toHaveTextContent('January')
        expect(january).not.toHaveTextContent(year)
      }
      expect(within(menu).getByRole('menuitem', { current: true })).toHaveTextContent('March')
      expect(within(menu).queryByRole('menuitem', { name: /2020/ })).not.toBeInTheDocument()
    },
  )

  it('sends the chosen target while keeping the pinned month controlled by scroll position', () => {
    const input = { ...props(), month: MONTHS[0]! }
    const { rerender } = render(<MonthScrubber {...input} currentKey="2026-11" />)
    const trigger = screen.getByRole('button')
    expect(trigger.closest('h2')).toHaveAttribute('data-pinned', 'true')
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: /March 2021/ }))
    expect(input.onMonth).toHaveBeenCalledExactlyOnceWith(MONTHS[2])
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger.closest('h2')).toHaveAttribute('data-pinned', 'true')
    rerender(<MonthScrubber {...input} />)
    expect(trigger.closest('h2')).toHaveAttribute('data-pinned', 'false')
    expect(input.onMonth).toHaveBeenCalledTimes(1)
  })

  it('closes stale choices as soon as the list becomes unavailable', () => {
    const input = props()
    const { rerender } = render(<MonthScrubber {...input} />)
    openMenu()
    rerender(<MonthScrubber {...input} disabled />)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button')).toBeDisabled()
    fireEvent.click(screen.getByRole('button'))
    expect(input.onMonth).not.toHaveBeenCalled()
  })

  it('jumps to the current month start repeatedly without changing months', () => {
    const input = props()
    const { rerender } = render(<MonthScrubber {...input} />)
    for (let count = 1; count <= 2; count++) {
      fireEvent.click(within(openMenu()).getByRole('menuitem', { current: true }))
      expect(input.onMonth).toHaveBeenNthCalledWith(count, MONTHS[2])
    }
    rerender(<MonthScrubber {...input} month={MONTHS[3]!} currentKey="2019-01" />)
    fireEvent.click(within(openMenu()).getByRole('menuitem', { current: true }))
    expect(input.onMonth).toHaveBeenNthCalledWith(3, MONTHS[3])
  })

  it('replaces filtered choices and leaves the post untouched on Escape', () => {
    const input = props()
    const { rerender } = render(<MonthScrubber {...input} />)
    const menu = openMenu()
    const filtered = MONTHS.filter(({ key }) => key === '2021-03')
    rerender(<MonthScrubber {...input} months={filtered} month={filtered[0]!} />)
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(1)
    expect(within(menu).getByRole('group')).toHaveAccessibleName('2021')
    expect(within(menu).getByRole('menuitem')).toHaveAccessibleName('March 2021 (3)')
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(input.onMonth).not.toHaveBeenCalled()
  })

  it.each([undefined, '2000-01'])(
    'does not pin a month when the scroll key is %s',
    (currentKey) => {
      const input = props()
      render(<MonthScrubber {...input} currentKey={currentKey} />)
      expect(screen.getByRole('heading')).toHaveAttribute('data-pinned', 'false')
      expect(within(openMenu()).getByRole('menuitem', { current: true })).toHaveAccessibleName(
        'March 2021 (3)',
      )
      expect(input.onMonth).not.toHaveBeenCalled()
    },
  )
})
