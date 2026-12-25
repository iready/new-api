/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ComboboxInput } from '../combobox-input'

const options = [
  { value: 'gpt-4o', label: 'gpt-4o' },
  { value: 'gpt-4o-mini', label: 'gpt-4o-mini' },
]

function Fixture() {
  const [value, setValue] = useState('')
  return (
    <ComboboxInput
      options={options}
      value={value}
      onValueChange={setValue}
      aria-label='Model'
    />
  )
}

function stubRect(
  element: Element,
  rect: { top: number; left: number; width: number; height: number }
) {
  element.getBoundingClientRect = () =>
    ({
      ...rect,
      bottom: rect.top + rect.height,
      right: rect.left + rect.width,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect
}

function dropdownOf(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="listbox"]')
    ?.parentElement as HTMLElement | null
}

describe('ComboboxInput dropdown placement', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('uses viewport-fixed coordinates when the portal target has no transform', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog'>
        <Fixture />
      </div>
    )
    const input = screen.getByLabelText('Model')
    stubRect(input, { top: 100, left: 50, width: 200, height: 32 })

    await user.click(input)

    await waitFor(() => {
      const dropdown = dropdownOf()
      expect(dropdown).not.toBeNull()
      expect(dropdown?.style.position).toBe('fixed')
      expect(dropdown?.style.top).toBe('136px')
      expect(dropdown?.style.left).toBe('50px')
      expect(dropdown?.style.width).toBe('200px')
    })
  })

  it('subtracts the containing block when the portal target translates', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog'>
        <Fixture />
      </div>
    )
    const dialog = screen.getByRole('dialog')
    const input = screen.getByLabelText('Model')
    // Tailwind v4 centres a dialog with the `translate` property, which
    // establishes a containing block just like `transform` does.
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (element: Element) =>
        ({
          transform: 'none',
          translate: element === dialog ? '-50% -50%' : 'none',
          scale: 'none',
          rotate: 'none',
        }) as CSSStyleDeclaration
    )
    stubRect(dialog, { top: 20, left: 20, width: 800, height: 600 })
    stubRect(input, { top: 120, left: 70, width: 200, height: 32 })

    await user.click(input)

    await waitFor(() => {
      const dropdown = dropdownOf()
      expect(dropdown).not.toBeNull()
      // Absolute inside the dialog, so the container origin is removed:
      // 156 - 20 = 136 vertically, 70 - 20 = 50 horizontally.
      expect(dropdown?.style.position).toBe('absolute')
      expect(dropdown?.style.top).toBe('136px')
      expect(dropdown?.style.left).toBe('50px')
    })
  })

  it('subtracts the containing block when only transform is set', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog'>
        <Fixture />
      </div>
    )
    const dialog = screen.getByRole('dialog')
    const input = screen.getByLabelText('Model')
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (element: Element) =>
        ({
          transform:
            element === dialog ? 'matrix(1, 0, 0, 1, -50, -50)' : 'none',
          translate: 'none',
          scale: 'none',
          rotate: 'none',
        }) as CSSStyleDeclaration
    )
    stubRect(dialog, { top: 20, left: 20, width: 800, height: 600 })
    stubRect(input, { top: 120, left: 70, width: 200, height: 32 })

    await user.click(input)

    await waitFor(() => {
      const dropdown = dropdownOf()
      expect(dropdown?.style.position).toBe('absolute')
      expect(dropdown?.style.top).toBe('136px')
      expect(dropdown?.style.left).toBe('50px')
    })
  })

  it('flips above the input when there is no room below', async () => {
    const user = userEvent.setup()
    render(
      <div role='dialog'>
        <Fixture />
      </div>
    )
    const input = screen.getByLabelText('Model')
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 400,
    })
    stubRect(input, { top: 320, left: 50, width: 200, height: 32 })

    await user.click(input)

    await waitFor(() => {
      const dropdown = dropdownOf()
      expect(dropdown).not.toBeNull()
      expect(dropdown?.style.transform).toBe('translateY(-100%)')
      // Anchored to the input's top edge, not its bottom.
      expect(dropdown?.style.top).toBe('316px')
    })
  })
})
