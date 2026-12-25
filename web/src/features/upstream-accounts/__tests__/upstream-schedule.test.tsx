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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { UpstreamAccount } from '@/features/upstream-accounts/api'
import {
  checkinCellSummary,
  DEFAULT_UPSTREAM_SCHEDULE,
  UpstreamScheduleBar,
} from '@/features/upstream-accounts/components/upstream-schedule-bar'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (!opts) return key
      return Object.entries(opts).reduce(
        (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
        key
      )
    },
  }),
}))

function makeAccount(overrides: Partial<UpstreamAccount> = {}): UpstreamAccount {
  return {
    id: 1,
    plugin: 'trae',
    account_id: 'acc-1',
    label: 'Account 1',
    expires_at: 0,
    needs_login: false,
    status: 'enabled',
    cooldown_until: 0,
    checkin_due_at: 1796644800,
    base_url: '',
    proxy: '',
    balance_supported: true,
    balance: {
      amount: 100,
      currency: 'USD',
      used: 0,
      limit: 0,
      unit: 'credits',
      error: '',
      updated_at: 1796626380,
      reset_at: 0,
    },
    checkin: {
      at: '',
      state: '',
      credits: 0,
      message: '',
    },
    bindings: [],
    today_used: 0,
    ...overrides,
  }
}

describe('UpstreamScheduleBar and checkinCellSummary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders live status summary and toggles auto check-in immediately', async () => {
    const user = userEvent.setup()
    const onSaveSchedule = vi.fn().mockResolvedValue(true)
    const onSaveServerAddress = vi.fn().mockResolvedValue(true)

    const items = [
      makeAccount({ id: 1, label: 'Alpha', checkin_today_state: 'checked' }),
      makeAccount({
        id: 2,
        label: 'Beta',
        checkin_today_state: 'retrying',
        checkin_attempts_today: 1,
        checkin_next_at: 1796628000,
      }),
      makeAccount({
        id: 3,
        label: 'Gamma',
        checkin_today_state: 'pending',
        checkin_next_at: 1796644800,
      }),
    ]

    render(
      <UpstreamScheduleBar
        schedule={DEFAULT_UPSTREAM_SCHEDULE}
        items={items}
        scheduleBusy={false}
        onSaveSchedule={onSaveSchedule}
        serverAddress='http://127.0.0.1:3001'
        serverAddressDraft='http://127.0.0.1:3001'
        serverAddressBusy={false}
        onServerAddressDraftChange={vi.fn()}
        onSaveServerAddress={onSaveServerAddress}
      />
    )

    expect(screen.getByText('Checked 1/3')).toBeTruthy()
    expect(screen.getByText('Retrying 1')).toBeTruthy()
    expect(screen.getByText('Every 30m')).toBeTruthy()

    const checkinSwitch = screen.getByRole('switch', { name: 'Auto check-in' })
    await user.click(checkinSwitch)

    expect(onSaveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        checkin_enabled: false,
        balance_enabled: true,
        balance_interval_minutes: 30,
      })
    )
  })

  it('validates invalid window hours inline in the settings dialog before saving', async () => {
    const user = userEvent.setup()
    const onSaveSchedule = vi.fn().mockResolvedValue(true)

    render(
      <UpstreamScheduleBar
        schedule={DEFAULT_UPSTREAM_SCHEDULE}
        items={[]}
        scheduleBusy={false}
        onSaveSchedule={onSaveSchedule}
        serverAddress=''
        serverAddressDraft=''
        serverAddressBusy={false}
        onServerAddressDraftChange={vi.fn()}
        onSaveServerAddress={vi.fn()}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Schedule settings' }))

    const startSelect = screen.getByLabelText('Start hour')
    const endSelect = screen.getByLabelText('End hour')

    await user.selectOptions(startSelect, '12')
    await user.selectOptions(endSelect, '10')

    expect(screen.getByText('End hour must be after start hour')).toBeTruthy()
    const saveButton = screen.getByRole('button', { name: 'Save' })
    expect((saveButton as HTMLButtonElement).disabled).toBe(true)

    await user.selectOptions(endSelect, '20')
    await user.click(screen.getByRole('button', { name: '60m' }))

    expect((saveButton as HTMLButtonElement).disabled).toBe(false)
    await user.click(saveButton)

    await waitFor(() => {
      expect(onSaveSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          checkin_start_hour: 12,
          checkin_end_hour: 20,
          balance_interval_minutes: 60,
        })
      )
    })
  })

  it('distinguishes today truth states without surfacing stale failures as failed today', () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      opts
        ? Object.entries(opts).reduce(
            (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
            key
          )
        : key

    const checked = checkinCellSummary(
      makeAccount({
        checkin_today_state: 'checked',
        checkin: { at: '2026-12-07', state: 'checked', credits: 100 },
      }),
      3,
      t
    )
    expect(checked.variant).toBe('secondary')
    expect(checked.label).toBe('Checked today · +100')

    const stalePending = checkinCellSummary(
      makeAccount({
        checkin_today_state: 'pending',
        checkin_next_at: 1796645849,
        checkin: {
          at: '2026-12-05',
          state: 'failed',
          credits: 100,
          message: 'busy',
        },
      }),
      3,
      t
    )
    expect(stalePending.variant).toBe('outline')
    expect(stalePending.subline).toBe('Last failed 2026-12-05')
    expect(stalePending.sublineDestructive).toBe(false)

    const retrying = checkinCellSummary(
      makeAccount({
        checkin_today_state: 'retrying',
        checkin_attempts_today: 1,
        checkin_next_at: 1796628000,
      }),
      3,
      t
    )
    expect(retrying.variant).toBe('warning')
    expect(retrying.label).toBe('Retrying 1/3')

    const failedToday = checkinCellSummary(
      makeAccount({
        checkin_today_state: 'failed',
        checkin_attempts_today: 3,
        checkin: {
          at: '2026-12-07',
          state: 'failed',
          credits: 0,
          message: 'too many users',
        },
      }),
      3,
      t
    )
    expect(failedToday.variant).toBe('destructive')
    expect(failedToday.label).toBe('Failed today')
    expect(failedToday.sublineDestructive).toBe(true)
  })
})
