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
import { Globe, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import type {
  UpstreamAccount,
  UpstreamSchedule,
  UpstreamScheduleUpdate,
} from '@/features/upstream-accounts/api'
import { cn } from '@/lib/utils'

export const DEFAULT_UPSTREAM_SCHEDULE: UpstreamSchedule = {
  checkin_enabled: true,
  checkin_start_hour: 8,
  checkin_end_hour: 22,
  checkin_max_attempts: 3,
  checkin_retry_minutes: 25,
  balance_enabled: true,
  balance_interval_minutes: 30,
  last_balance_at: 0,
  next_balance_at: 0,
}

const BALANCE_PRESET_MINUTES = [15, 30, 60, 120] as const

export function formatHourLabel(hour: number): string {
  const clamped = Math.max(0, Math.min(24, Math.trunc(hour)))
  return `${String(clamped).padStart(2, '0')}:00`
}

export function formatClockTime(unixSeconds: number): string {
  if (!unixSeconds || unixSeconds <= 0) return '-'
  return new Date(unixSeconds * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export type CheckinCellSummary = {
  variant: 'outline' | 'secondary' | 'warning' | 'destructive'
  label: string
  subline: string
  sublineDestructive: boolean
  tooltip: string
  unsupported: boolean
}

export function checkinCellSummary(
  account: UpstreamAccount,
  maxAttempts: number,
  t: (key: string, opts?: Record<string, unknown>) => string
): CheckinCellSummary {
  const state = account.checkin_today_state
  const msg = account.checkin.message || ''

  if (state === 'unsupported') {
    return {
      variant: 'outline',
      label: '-',
      subline: '',
      sublineDestructive: false,
      tooltip: '',
      unsupported: true,
    }
  }

  if (
    state === 'checked' ||
    (!state &&
      (account.checkin.state === 'checked' ||
        account.checkin.state === 'already'))
  ) {
    return {
      variant: 'secondary',
      label:
        account.checkin.credits > 0
          ? `${t('Checked today')} · +${account.checkin.credits}`
          : t('Checked today'),
      subline: account.checkin.at || '-',
      sublineDestructive: false,
      tooltip: msg,
      unsupported: false,
    }
  }

  if (state === 'retrying') {
    const nextAt = account.checkin_next_at ?? 0
    return {
      variant: 'warning',
      label: t('Retrying {{attempt}}/{{max}}', {
        attempt: account.checkin_attempts_today || 1,
        max: maxAttempts || 3,
      }),
      subline:
        nextAt > 0
          ? t('Next retry {{time}}', { time: formatClockTime(nextAt) })
          : '',
      sublineDestructive: false,
      tooltip: msg,
      unsupported: false,
    }
  }

  if (
    state === 'failed' ||
    (!state && account.checkin.state && account.checkin.state !== 'pending')
  ) {
    return {
      variant: 'destructive',
      label: t('Failed today'),
      subline: msg || account.checkin.at || '-',
      sublineDestructive: Boolean(msg),
      tooltip: msg,
      unsupported: false,
    }
  }

  if (state === 'paused') {
    const prev = account.checkin.at
      ? account.checkin.state !== 'checked' &&
        account.checkin.state !== 'already'
        ? t('Last failed {{date}}', { date: account.checkin.at })
        : t('Last {{date}}', { date: account.checkin.at })
      : '-'
    return {
      variant: 'outline',
      label: t('Paused'),
      subline: prev,
      sublineDestructive: false,
      tooltip: msg,
      unsupported: false,
    }
  }

  const nextAt =
    (account.checkin_next_at ?? 0) > 0
      ? (account.checkin_next_at as number)
      : account.checkin_due_at
  const history = account.checkin.at
    ? account.checkin.state &&
      account.checkin.state !== 'checked' &&
      account.checkin.state !== 'already'
      ? t('Last failed {{date}}', { date: account.checkin.at })
      : t('Last {{date}}', { date: account.checkin.at })
    : ''

  return {
    variant: 'outline',
    label:
      nextAt > 0
        ? t('Scheduled {{time}}', { time: formatClockTime(nextAt) })
        : t('Pending check-in'),
    subline: history,
    sublineDestructive: false,
    tooltip: msg,
    unsupported: false,
  }
}

export function toScheduleUpdate(schedule: UpstreamSchedule): UpstreamScheduleUpdate {
  return {
    checkin_enabled: schedule.checkin_enabled,
    checkin_start_hour: schedule.checkin_start_hour,
    checkin_end_hour: schedule.checkin_end_hour,
    checkin_max_attempts: schedule.checkin_max_attempts,
    checkin_retry_minutes: schedule.checkin_retry_minutes,
    balance_enabled: schedule.balance_enabled,
    balance_interval_minutes: schedule.balance_interval_minutes,
  }
}

export function validateScheduleDraft(
  draft: UpstreamScheduleUpdate,
  t: (key: string) => string
): {
  windowError?: string
  attemptsError?: string
  retryError?: string
  intervalError?: string
} {
  const errors: {
    windowError?: string
    attemptsError?: string
    retryError?: string
    intervalError?: string
  } = {}
  if (
    !Number.isInteger(draft.checkin_start_hour) ||
    !Number.isInteger(draft.checkin_end_hour) ||
    draft.checkin_start_hour < 0 ||
    draft.checkin_start_hour > 23 ||
    draft.checkin_end_hour < 1 ||
    draft.checkin_end_hour > 24 ||
    draft.checkin_end_hour <= draft.checkin_start_hour
  ) {
    errors.windowError = t('End hour must be after start hour')
  }
  if (
    !Number.isInteger(draft.checkin_max_attempts) ||
    draft.checkin_max_attempts < 1 ||
    draft.checkin_max_attempts > 10
  ) {
    errors.attemptsError = t('Enter an integer from 1 to 10')
  }
  if (
    !Number.isInteger(draft.checkin_retry_minutes) ||
    draft.checkin_retry_minutes < 5 ||
    draft.checkin_retry_minutes > 180
  ) {
    errors.retryError = t('Enter an integer from 5 to 180')
  }
  if (
    !Number.isInteger(draft.balance_interval_minutes) ||
    draft.balance_interval_minutes < 5 ||
    draft.balance_interval_minutes > 720
  ) {
    errors.intervalError = t('Enter an integer from 5 to 720')
  }
  return errors
}

type UpstreamScheduleBarProps = {
  schedule: UpstreamSchedule
  items: UpstreamAccount[]
  scheduleBusy: boolean
  onSaveSchedule: (next: UpstreamScheduleUpdate) => Promise<boolean>
  serverAddress: string
  serverAddressDraft: string
  serverAddressBusy: boolean
  onServerAddressDraftChange: (value: string) => void
  onSaveServerAddress: () => Promise<boolean>
}

export function UpstreamScheduleBar({
  schedule,
  items,
  scheduleBusy,
  onSaveSchedule,
  serverAddress,
  serverAddressDraft,
  serverAddressBusy,
  onServerAddressDraftChange,
  onSaveServerAddress,
}: UpstreamScheduleBarProps) {
  const { t } = useTranslation()
  const [callbackOpen, setCallbackOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [draft, setDraft] = useState<UpstreamScheduleUpdate>(() =>
    toScheduleUpdate(schedule)
  )

  useEffect(() => {
    if (!dialogOpen) {
      setDraft(toScheduleUpdate(schedule))
    }
  }, [dialogOpen, schedule])

  const summary = useMemo(() => {
    let supported = 0
    let checked = 0
    let retrying = 0
    let failed = 0
    let nextDueAccount: { name: string; at: number } | null = null
    let latestBalanceAt = schedule.last_balance_at

    for (const item of items) {
      if (item.balance.updated_at > latestBalanceAt) {
        latestBalanceAt = item.balance.updated_at
      }
      const state = item.checkin_today_state
      if (state === 'unsupported') continue
      if (state) {
        supported++
        if (state === 'checked') checked++
        else if (state === 'retrying') retrying++
        else if (state === 'failed') failed++
        if (
          (state === 'pending' || state === 'retrying') &&
          (item.checkin_next_at ?? 0) > 0
        ) {
          const at = item.checkin_next_at as number
          if (!nextDueAccount || at < nextDueAccount.at) {
            nextDueAccount = {
              name: item.label || item.account_id.slice(0, 8),
              at,
            }
          }
        }
      } else {
        supported++
        if (item.checkin.state === 'checked' || item.checkin.state === 'already') {
          checked++
        }
      }
    }

    return {
      supported,
      checked,
      retrying,
      failed,
      nextDueAccount,
      latestBalanceAt,
    }
  }, [items, schedule.last_balance_at])

  const errors = useMemo(() => validateScheduleDraft(draft, t), [draft, t])
  const hasErrors = Boolean(
    errors.windowError ||
      errors.attemptsError ||
      errors.retryError ||
      errors.intervalError
  )

  const openScheduleDialog = () => {
    setDraft(toScheduleUpdate(schedule))
    setDialogOpen(true)
  }

  const submitDialog = async () => {
    if (hasErrors) return
    const ok = await onSaveSchedule(draft)
    if (ok) {
      setDialogOpen(false)
    }
  }

  const callbackMismatch = useMemo(() => {
    if (typeof window === 'undefined') return false
    const trimmed = serverAddress.trim()
    if (!trimmed) return true
    try {
      const configuredHost = new URL(trimmed).hostname
      const currentHost = window.location.hostname
      const isLoopback = (h: string) =>
        h === 'localhost' || h === '127.0.0.1' || h === '::1'
      return isLoopback(configuredHost) && !isLoopback(currentHost)
    } catch {
      return true
    }
  }, [serverAddress])

  const handleSaveCallback = async () => {
    const ok = await onSaveServerAddress()
    if (ok) {
      setCallbackOpen(false)
    }
  }

  return (
    <>
      {callbackMismatch && (
        <div className='mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/70 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100'>
          <span className='flex items-center gap-1.5'>
            <Globe className='size-3.5 shrink-0 text-amber-600 dark:text-amber-400' />
            {serverAddress
              ? t(
                  'Callback address ({{address}}) points to localhost, which may break vendor sign-in from this browser.',
                  { address: serverAddress }
                )
              : t(
                  'Not set. Vendor sign-in cannot finish until this is the address your browser uses to reach this instance.'
                )}
          </span>
          <Button
            size='xs'
            variant='outline'
            className='border-amber-400/60 bg-background/70'
            onClick={() => setCallbackOpen(true)}
          >
            {t('Set callback address')}
          </Button>
        </div>
      )}
      <div className='bg-card mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5'>
        <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2'>
          {/* Auto check-in status */}
          <div className='flex flex-wrap items-center gap-2'>
            <span
              aria-hidden='true'
              className={cn(
                'size-2 shrink-0 rounded-full',
                schedule.checkin_enabled
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/40'
              )}
            />
            <Switch
              size='sm'
              checked={schedule.checkin_enabled}
              disabled={scheduleBusy}
              aria-label={t('Auto check-in')}
              onCheckedChange={(checked) =>
                void onSaveSchedule({
                  ...toScheduleUpdate(schedule),
                  checkin_enabled: Boolean(checked),
                })
              }
            />
            <span className='text-xs font-medium'>{t('Auto check-in')}</span>
            <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs tabular-nums'>
              {summary.supported > 0 && (
                <span className='text-foreground font-medium'>
                  {t('Checked {{done}}/{{total}}', {
                    done: summary.checked,
                    total: summary.supported,
                  })}
                </span>
              )}
              {summary.retrying > 0 && (
                <Badge variant='warning' className='h-5 px-1.5 text-[11px]'>
                  {t('Retrying {{count}}', { count: summary.retrying })}
                </Badge>
              )}
              {summary.failed > 0 && (
                <Badge variant='destructive' className='h-5 px-1.5 text-[11px]'>
                  {t('Failed {{count}}', { count: summary.failed })}
                </Badge>
              )}
              {schedule.checkin_enabled && summary.nextDueAccount && (
                <span>
                  ·{' '}
                  {t('Next {{time}} ({{name}})', {
                    time: formatClockTime(summary.nextDueAccount.at),
                    name: summary.nextDueAccount.name,
                  })}
                </span>
              )}
              <span className='opacity-75'>
                ·{' '}
                {t('{{start}}-{{end}} · max {{max}}x / {{retry}}m', {
                  start: formatHourLabel(schedule.checkin_start_hour),
                  end: formatHourLabel(schedule.checkin_end_hour),
                  max: schedule.checkin_max_attempts,
                  retry: schedule.checkin_retry_minutes,
                })}
              </span>
            </div>
          </div>

          <div className='bg-border hidden h-4 w-px lg:block' />

          {/* Auto balance refresh status */}
          <div className='flex flex-wrap items-center gap-2'>
            <span
              aria-hidden='true'
              className={cn(
                'size-2 shrink-0 rounded-full',
                schedule.balance_enabled
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/40'
              )}
            />
            <Switch
              size='sm'
              checked={schedule.balance_enabled}
              disabled={scheduleBusy}
              aria-label={t('Auto balance refresh')}
              onCheckedChange={(checked) =>
                void onSaveSchedule({
                  ...toScheduleUpdate(schedule),
                  balance_enabled: Boolean(checked),
                })
              }
            />
            <span className='text-xs font-medium'>
              {t('Auto balance refresh')}
            </span>
            <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs tabular-nums'>
              {schedule.balance_enabled ? (
                <>
                  <span>
                    {t('Every {{minutes}}m', {
                      minutes: schedule.balance_interval_minutes,
                    })}
                  </span>
                  {summary.latestBalanceAt > 0 && (
                    <span>
                      ·{' '}
                      {t('Last {{time}}', {
                        time: formatClockTime(summary.latestBalanceAt),
                      })}
                    </span>
                  )}
                  {schedule.next_balance_at > 0 && (
                    <span>
                      ·{' '}
                      {t('Next {{time}}', {
                        time: formatClockTime(schedule.next_balance_at),
                      })}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span>{t('Paused')}</span>
                  {summary.latestBalanceAt > 0 && (
                    <span>
                      ·{' '}
                      {t('Last {{time}}', {
                        time: formatClockTime(summary.latestBalanceAt),
                      })}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right controls: Callback address popover + Schedule settings dialog trigger */}
        <div className='flex shrink-0 items-center gap-2'>
          <Popover open={callbackOpen} onOpenChange={setCallbackOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant='outline'
                  size='sm'
                  className={cn(
                    'h-7 max-w-56 gap-1.5 px-2.5 text-xs',
                    !serverAddress && 'border-amber-500/50 text-amber-600 dark:text-amber-400'
                  )}
                />
              }
            >
              <Globe className='size-3.5 shrink-0' />
              <span className='truncate'>
                {serverAddress || t('Set callback address')}
              </span>
            </PopoverTrigger>
            <PopoverContent align='end' className='w-80 p-3'>
              <div className='space-y-2'>
                <div className='text-xs font-medium'>{t('Server Address')}</div>
                <div className='flex items-center gap-2'>
                  <Input
                    className='h-8 min-w-0 flex-1 text-xs'
                    value={serverAddressDraft}
                    onChange={(event) =>
                      onServerAddressDraftChange(event.target.value)
                    }
                    placeholder='https://yourdomain.com'
                    disabled={serverAddressBusy}
                  />
                  <Button
                    size='sm'
                    className='h-8'
                    disabled={
                      serverAddressBusy ||
                      serverAddressDraft.trim() === serverAddress
                    }
                    onClick={() => void handleSaveCallback()}
                  >
                    {serverAddressBusy && <Spinner className='size-3.5' />}
                    {t('Save')}
                  </Button>
                </div>
                <p className='text-muted-foreground text-xs'>
                  {serverAddress
                    ? t(
                        'Vendor sign-in returns the browser to {{address}}/authorize. Change it here if this instance is reached through another address.',
                        { address: serverAddress }
                      )
                    : t(
                        'Not set. Vendor sign-in cannot finish until this is the address your browser uses to reach this instance.'
                      )}
                </p>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            variant='outline'
            size='sm'
            className='h-7 gap-1.5 px-2.5 text-xs'
            onClick={openScheduleDialog}
          >
            <SlidersHorizontal className='size-3.5' />
            {t('Schedule settings')}
          </Button>
        </div>
      </div>

      {/* Schedule Settings Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('Schedule settings')}</DialogTitle>
            <DialogDescription>
              {t(
                'Saved in the database and applied immediately without environment variables or restart.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className='space-y-4'>
            {/* Section 1: Auto check-in */}
            <div className='space-y-3 rounded-lg border p-3'>
              <div className='flex items-center justify-between gap-2'>
                <div>
                  <div className='text-sm font-medium'>{t('Auto check-in')}</div>
                  <div className='text-muted-foreground text-xs'>
                    {t('Daily check-in window (Beijing time)')}
                  </div>
                </div>
                <Switch
                  checked={draft.checkin_enabled}
                  aria-label={t('Enable auto check-in')}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({
                      ...prev,
                      checkin_enabled: Boolean(checked),
                    }))
                  }
                />
              </div>

              <div className='grid grid-cols-2 gap-3'>
                <div className='space-y-1'>
                  <label
                    htmlFor='checkin-start-hour'
                    className='text-xs font-medium'
                  >
                    {t('Start hour')}
                  </label>
                  <select
                    id='checkin-start-hour'
                    aria-describedby={
                      errors.windowError ? 'checkin-window-error' : undefined
                    }
                    className='border-input bg-background h-8 w-full rounded-lg border px-2 text-xs'
                    value={draft.checkin_start_hour}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        checkin_start_hour: Number(event.target.value),
                      }))
                    }
                  >
                    {Array.from({ length: 24 }, (_, hour) => (
                      <option key={hour} value={hour}>
                        {formatHourLabel(hour)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className='space-y-1'>
                  <label
                    htmlFor='checkin-end-hour'
                    className='text-xs font-medium'
                  >
                    {t('End hour')}
                  </label>
                  <select
                    id='checkin-end-hour'
                    aria-describedby={
                      errors.windowError ? 'checkin-window-error' : undefined
                    }
                    className='border-input bg-background h-8 w-full rounded-lg border px-2 text-xs'
                    value={draft.checkin_end_hour}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        checkin_end_hour: Number(event.target.value),
                      }))
                    }
                  >
                    {Array.from({ length: 24 }, (_, idx) => idx + 1).map(
                      (hour) => (
                        <option key={hour} value={hour}>
                          {formatHourLabel(hour)}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>
              {errors.windowError && (
                <p id='checkin-window-error' className='text-destructive text-xs'>
                  {errors.windowError}
                </p>
              )}

              <div className='grid grid-cols-2 gap-3'>
                <div className='space-y-1'>
                  <label
                    htmlFor='checkin-max-attempts'
                    className='text-xs font-medium'
                  >
                    {t('Max attempts per day')}
                  </label>
                  <Input
                    id='checkin-max-attempts'
                    type='number'
                    min={1}
                    max={10}
                    className='h-8 text-xs'
                    aria-describedby={
                      errors.attemptsError ? 'checkin-attempts-error' : undefined
                    }
                    value={draft.checkin_max_attempts}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        checkin_max_attempts: Number(event.target.value),
                      }))
                    }
                  />
                  {errors.attemptsError && (
                    <p
                      id='checkin-attempts-error'
                      className='text-destructive text-xs'
                    >
                      {errors.attemptsError}
                    </p>
                  )}
                </div>

                <div className='space-y-1'>
                  <label
                    htmlFor='checkin-retry-minutes'
                    className='text-xs font-medium'
                  >
                    {t('Retry interval (min)')}
                  </label>
                  <Input
                    id='checkin-retry-minutes'
                    type='number'
                    min={5}
                    max={180}
                    className='h-8 text-xs'
                    aria-describedby={
                      errors.retryError ? 'checkin-retry-error' : undefined
                    }
                    value={draft.checkin_retry_minutes}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        checkin_retry_minutes: Number(event.target.value),
                      }))
                    }
                  />
                  {errors.retryError && (
                    <p
                      id='checkin-retry-error'
                      className='text-destructive text-xs'
                    >
                      {errors.retryError}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Section 2: Auto balance refresh */}
            <div className='space-y-3 rounded-lg border p-3'>
              <div className='flex items-center justify-between gap-2'>
                <div className='text-sm font-medium'>
                  {t('Auto balance refresh')}
                </div>
                <Switch
                  checked={draft.balance_enabled}
                  aria-label={t('Enable auto balance refresh')}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({
                      ...prev,
                      balance_enabled: Boolean(checked),
                    }))
                  }
                />
              </div>

              <div className='space-y-1.5'>
                <label
                  htmlFor='balance-interval-minutes'
                  className='text-xs font-medium'
                >
                  {t('Refresh interval (min)')}
                </label>
                <div className='flex flex-wrap items-center gap-2'>
                  <Input
                    id='balance-interval-minutes'
                    type='number'
                    min={5}
                    max={720}
                    className='h-8 w-28 text-xs'
                    aria-describedby={
                      errors.intervalError ? 'balance-interval-error' : undefined
                    }
                    value={draft.balance_interval_minutes}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        balance_interval_minutes: Number(event.target.value),
                      }))
                    }
                  />
                  <div className='flex flex-wrap items-center gap-1'>
                    {BALANCE_PRESET_MINUTES.map((minutes) => (
                      <Button
                        key={minutes}
                        type='button'
                        size='xs'
                        variant={
                          draft.balance_interval_minutes === minutes
                            ? 'secondary'
                            : 'outline'
                        }
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            balance_interval_minutes: minutes,
                          }))
                        }
                      >
                        {t('{{minutes}}m', { minutes })}
                      </Button>
                    ))}
                  </div>
                </div>
                {errors.intervalError && (
                  <p
                    id='balance-interval-error'
                    className='text-destructive text-xs'
                  >
                    {errors.intervalError}
                  </p>
                )}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setDialogOpen(false)}
              disabled={scheduleBusy}
            >
              {t('Cancel')}
            </Button>
            <Button
              onClick={() => void submitDialog()}
              disabled={scheduleBusy || hasErrors}
            >
              {scheduleBusy && <Spinner className='size-3.5' />}
              {t('Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
