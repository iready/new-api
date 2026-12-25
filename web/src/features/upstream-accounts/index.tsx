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
import {
  CalendarCheck,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  LogIn,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  bindUpstreamAccount,
  checkInUpstreamAccounts,
  clearUpstreamAccountCooldown,
  continueUpstreamAccountLogin,
  deleteUpstreamAccount,
  exportUpstreamAccounts,
  importUpstreamAccounts,
  listUpstreamAccountChannels,
  listUpstreamAccounts,
  refreshUpstreamBalances,
  startUpstreamAccountLogin,
  unbindUpstreamAccount,
  updateUpstreamAccount,
  updateUpstreamAccountStatus,
  updateUpstreamSchedule,
  type BindableChannel,
  type UpstreamAccount,
  type UpstreamLoginStep,
  type UpstreamSchedule,
  type UpstreamScheduleUpdate,
} from '@/features/upstream-accounts/api'
import {
  checkinCellSummary,
  DEFAULT_UPSTREAM_SCHEDULE,
  UpstreamScheduleBar,
} from '@/features/upstream-accounts/components/upstream-schedule-bar'
import { api } from '@/lib/api'
import {
  getChannel,
} from '@/features/channels/api'
import { ChannelsProvider } from '@/features/channels/components/channels-provider'
import { ChannelBatchSyncDialog } from '@/features/channels/components/dialogs/channel-batch-sync-dialog'
import { ChannelMutateDrawer } from '@/features/channels/components/drawers/channel-mutate-drawer'
import type { Channel } from '@/features/channels/types'
import { UpstreamBulkBar } from '@/features/upstream-accounts/components/upstream-bulk-bar'
import { UpstreamPoolChannelDialog } from '@/features/upstream-accounts/components/upstream-pool-channel-dialog'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function toAccount(value: unknown): UpstreamAccount | null {
  if (!isRecord(value)) return null
  const balance = isRecord(value.balance) ? value.balance : {}
  const checkin = isRecord(value.checkin) ? value.checkin : {}
  const bindings = Array.isArray(value.bindings)
    ? value.bindings.filter(isRecord).map((binding) => ({
        channel_id: number(binding.channel_id),
        channel_name: text(binding.channel_name),
        sort: number(binding.sort),
      }))
    : []
  const status =
    value.status === 'enabled' ||
    value.status === 'disabled' ||
    value.status === 'auto_disabled' ||
    value.status === 'needs_login' ||
    value.status === 'cooling'
      ? value.status
      : 'disabled'
  return {
    id: number(value.id),
    plugin: text(value.plugin),
    realm: text(value.realm) || undefined,
    account_id: text(value.account_id),
    label: text(value.label),
    expires_at: number(value.expires_at),
    needs_login: value.needs_login === true,
    status,
    disabled_reason: text(value.disabled_reason),
    disabled_time: number(value.disabled_time),
    cooldown_until: number(value.cooldown_until),
    checkin_due_at: number(value.checkin_due_at),
    checkin_today_state:
      value.checkin_today_state === 'unsupported' ||
      value.checkin_today_state === 'checked' ||
      value.checkin_today_state === 'pending' ||
      value.checkin_today_state === 'retrying' ||
      value.checkin_today_state === 'failed' ||
      value.checkin_today_state === 'paused'
        ? value.checkin_today_state
        : undefined,
    checkin_attempts_today: number(value.checkin_attempts_today),
    checkin_next_at: number(value.checkin_next_at),
    model_cooldowns:
      value.model_cooldowns && typeof value.model_cooldowns === 'object'
        ? Object.fromEntries(
            Object.entries(value.model_cooldowns).map(([model, until]) => [
              model,
              number(until),
            ])
          )
        : undefined,
    base_url: text(value.base_url),
    proxy: text(value.proxy),
    balance_supported: value.balance_supported === true,
    balance: {
      amount: number(balance.amount),
      currency: text(balance.currency),
      used: number(balance.used),
      limit: number(balance.limit),
      unit: text(balance.unit),
      error: text(balance.error),
      updated_at: number(balance.updated_at),
      reset_at: number(balance.reset_at),
      details: Array.isArray(balance.details)
        ? balance.details.map((row) => ({
            name: text(row.name),
            remaining: number(row.remaining),
            used: number(row.used),
            size: number(row.size),
            unit: text(row.unit),
            expires_at: number(row.expires_at),
            grant_reason: text(row.grant_reason),
            in_use: row.in_use === true,
            expired: row.expired === true,
          }))
        : undefined,
    },
    checkin: {
      at: text(checkin.at),
      state: text(checkin.state),
      credits: number(checkin.credits),
      message: text(checkin.message),
    },
    bindings,
    today_used: number(value.today_used),
  }
}

function fmtCredits(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

function remainingCreditsOf(account: UpstreamAccount): number | null {
  const balance = account.balance
  if (balance.error) return null
  if (balance.limit > 0) return Math.max(0, balance.limit - balance.used)
  if (balance.amount > 0) return balance.amount
  if (account.checkin.credits > 0) return account.checkin.credits
  return null
}

function humanExpiry(
  until: number,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  if (!until || until <= 0 || until >= 4102444800) return t('No expiry')
  const seconds = Math.ceil((until * 1000 - Date.now()) / 1000)
  const past = seconds < 0
  const abs = Math.abs(seconds)
  let value: number
  let unit: string
  if (abs >= 86400) {
    value = Math.ceil(abs / 86400)
    unit = past ? '{{count}} days ago' : 'in {{count}} days'
  } else if (abs >= 3600) {
    value = Math.ceil(abs / 3600)
    unit = past ? '{{count}} hours ago' : 'in {{count}} hours'
  } else {
    value = Math.ceil(abs / 60)
    unit = past ? '{{count}} minutes ago' : 'in {{count}} minutes'
  }
  return t(unit, { count: value })
}

function modelCooldownText(until: number): string {
  const end = new Date(until * 1000)
  const hm = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
  const now = new Date()
  if (end.toDateString() === now.toDateString()) return hm
  return `${end.getMonth() + 1}/${end.getDate()} ${hm}`
}

function hasAnyCooldown(account: UpstreamAccount): boolean {
  const nowSec = Math.floor(Date.now() / 1000)
  if (account.cooldown_until > nowSec) return true
  return Boolean(
    account.model_cooldowns && Object.keys(account.model_cooldowns).length > 0
  )
}

function hasIssue(account: UpstreamAccount): boolean {
  return (
    account.needs_login ||
    account.status === 'auto_disabled' ||
    account.status === 'cooling' ||
    hasAnyCooldown(account) ||
    Boolean(account.balance.error)
  )
}

function pluginDisplayName(plugin: string): string {
  if (plugin === 'workbuddy') return 'WorkBuddy'
  if (plugin === 'trae') return 'Trae'
  if (plugin === 'qoder') return 'Qoder'
  return plugin
}

function pluginBadgeClass(plugin: string): string {
  if (plugin === 'workbuddy') {
    return 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400'
  }
  if (plugin === 'trae') {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
  }
  if (plugin === 'qoder') {
    return 'border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400'
  }
  return ''
}

function displayLabel(account: UpstreamAccount): string {
  return account.label || account.account_id.slice(0, 12)
}

function statusBadgeVariant(
  status: UpstreamAccount['status']
): 'secondary' | 'warning' | 'outline' | 'destructive' {
  if (status === 'enabled') return 'secondary'
  if (status === 'cooling') return 'warning'
  if (status === 'disabled') return 'outline'
  return 'destructive'
}

function statusBadgeLabel(
  account: UpstreamAccount,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  if (account.status === 'enabled') return t('Enabled')
  if (account.status === 'cooling') {
    return `${t('Cooling')} · ${humanExpiry(account.cooldown_until, t)}`
  }
  if (account.status === 'needs_login') return t('Login required')
  if (account.status === 'auto_disabled') return t('Auto disabled')
  return t('Disabled')
}

type PluginFilter = 'all' | 'workbuddy' | 'trae' | 'qoder'
type StatusFilter = 'all' | 'enabled' | 'issues' | 'unbound'

function toSchedule(value: unknown): UpstreamSchedule | null {
  if (!isRecord(value)) return null
  return {
    checkin_enabled: value.checkin_enabled !== false,
    checkin_start_hour: number(value.checkin_start_hour) || 8,
    checkin_end_hour: number(value.checkin_end_hour) || 22,
    checkin_max_attempts: number(value.checkin_max_attempts) || 3,
    checkin_retry_minutes: number(value.checkin_retry_minutes) || 25,
    balance_enabled: value.balance_enabled !== false,
    balance_interval_minutes: number(value.balance_interval_minutes) || 30,
    last_balance_at: number(value.last_balance_at),
    next_balance_at: number(value.next_balance_at),
  }
}

export function UpstreamAccounts() {
  const { t } = useTranslation()
  const [items, setItems] = useState<UpstreamAccount[]>([])
  const [expandedDetails, setExpandedDetails] = useState<number[]>([])
  const [loading, setLoading] = useState(false)
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({})

  // Filters
  const [pluginFilter, setPluginFilter] = useState<PluginFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')

  // Import dialog
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Inline bind popover
  const [bindPopoverAccountId, setBindPopoverAccountId] = useState<number | null>(null)
  const [bindChannels, setBindChannels] = useState<BindableChannel[]>([])
  const [bindChannelsLoading, setBindChannelsLoading] = useState(false)

  // Login / Re-login dialog
  const [loginOpen, setLoginOpen] = useState(false)
  const [reloginTarget, setReloginTarget] = useState<UpstreamAccount | null>(null)
  const [loginPlugin, setLoginPlugin] = useState('workbuddy')
  const [loginBaseURL, setLoginBaseURL] = useState('')
  const [loginFlow, setLoginFlow] = useState('')
  const [loginStep, setLoginStep] = useState<UpstreamLoginStep | null>(null)
  const [loginFields, setLoginFields] = useState<Record<string, string>>({})
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginPasteOpen, setLoginPasteOpen] = useState(false)

  // Edit dialog
  const [editTarget, setEditTarget] = useState<UpstreamAccount | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [editProxy, setEditProxy] = useState('')
  const [editBaseURL, setEditBaseURL] = useState('')

  // Delete confirmation dialog
  const [deleteTarget, setDeleteTarget] = useState<UpstreamAccount | null>(null)
  // Unbind confirmation dialog (prevents accidental clicks on badge ×)
  const [unbindTarget, setUnbindTarget] = useState<{
    account: UpstreamAccount
    channelId: number
    channelName: string
  } | null>(null)
  // Direct slide-over channel editor drawer
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null)
  const [channelDrawerOpen, setChannelDrawerOpen] = useState(false)

  // Batch selection & dialogs
  const [selectedAccountIds, setSelectedAccountIds] = useState<number[]>([])
  const [batchSyncOpen, setBatchSyncOpen] = useState(false)
  const [poolChannelDialogOpen, setPoolChannelDialogOpen] = useState(false)

  const isBusy = useCallback(
    (key: string) => Boolean(busyKeys[key]),
    [busyKeys]
  )

  const setKeyBusy = useCallback((key: string, value: boolean) => {
    setBusyKeys((prev) => {
      if (value) return { ...prev, [key]: true }
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  // The vendor redirects the browser back to this origin, so the address has to
  // be the one a browser can reach. It lives in System Settings, but a plugin
  // login fails without it, which makes it part of managing accounts.
  const [serverAddress, setServerAddress] = useState('')
  const [serverAddressDraft, setServerAddressDraft] = useState('')
  const [serverAddressBusy, setServerAddressBusy] = useState(false)
  const [schedule, setSchedule] = useState<UpstreamSchedule>(
    DEFAULT_UPSTREAM_SCHEDULE
  )
  const [scheduleBusy, setScheduleBusy] = useState(false)

  const loadServerAddress = useCallback(async () => {
    try {
      const response = await api.get('/api/status')
      const status = response.data
      const value =
        status && typeof status === 'object'
          ? String(
              (status as Record<string, unknown>).server_address ??
                (status as Record<string, unknown>).data ??
                ''
            )
          : ''
      const resolved =
        typeof (status as Record<string, unknown>)?.data === 'object' &&
        (status as Record<string, unknown>).data !== null
          ? String(
              ((status as Record<string, unknown>).data as Record<string, unknown>)
                .server_address ?? ''
            )
          : value
      setServerAddress(resolved)
      setServerAddressDraft(resolved)
    } catch {
      // A missing status must not block the account list.
    }
  }, [])

  const saveServerAddress = async (): Promise<boolean> => {
    setServerAddressBusy(true)
    try {
      await requireServerSuccess(
        await api.put('/api/option/', {
          key: 'ServerAddress',
          value: serverAddressDraft.trim().replace(/\/+$/, ''),
        })
      )
      toast.success(t('Saved'))
      await loadServerAddress()
      return true
    } catch (error) {
      handleServerError(error, t('The action failed'))
      return false
    } finally {
      setServerAddressBusy(false)
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const body = await listUpstreamAccounts()
      const list =
        isRecord(body) && isRecord(body.data) && Array.isArray(body.data.items)
          ? body.data.items
          : []
      setItems(
        list
          .map(toAccount)
          .filter((item): item is UpstreamAccount => item !== null)
      )
      const nextSchedule =
        isRecord(body) && isRecord(body.data) ? toSchedule(body.data.schedule) : null
      if (nextSchedule) {
        setSchedule(nextSchedule)
      }
    } catch (error) {
      handleServerError(error, t('Refresh the list and try again.'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const saveSchedule = async (next: UpstreamScheduleUpdate): Promise<boolean> => {
    setScheduleBusy(true)
    try {
      const response = await updateUpstreamSchedule(next)
      await requireServerSuccess(response)
      const parsed =
        isRecord(response) && isRecord(response.data)
          ? toSchedule(response.data.schedule)
          : null
      if (parsed) {
        setSchedule(parsed)
      }
      toast.success(t('Saved'))
      await load()
      return true
    } catch (error) {
      handleServerError(error, t('The action failed'))
      return false
    } finally {
      setScheduleBusy(false)
    }
  }

  useEffect(() => {
    void load()
    void loadServerAddress()
  }, [load, loadServerAddress])

  const run = async (key: string, action: () => Promise<unknown>) => {
    setKeyBusy(key, true)
    try {
      const body = await action()
      const results =
        isRecord(body) && isRecord(body.data) && Array.isArray(body.data.items)
          ? body.data.items
          : []
      const failed = results.filter((item) => isRecord(item) && item.ok !== true)
      if (failed.length) {
        const succeededCount = results.length - failed.length
        const summaryParts = failed.slice(0, 3).map((item) => {
          const aid = isRecord(item) ? number(item.account_id) : 0
          const acc = items.find((row) => row.id === aid)
          const label = acc ? displayLabel(acc) : aid ? `#${aid}` : ''
          const msg = isRecord(item) ? text(item.message) : ''
          return label && msg ? `${label}: ${msg}` : label || msg
        })
        const more = failed.length > 3 ? ` …(+${failed.length - 3})` : ''
        const detail = summaryParts.filter(Boolean).join('；') + more
        if (results.length > 1) {
          toast.error(
            t('{{ok}} succeeded, {{failed}} failed', {
              ok: succeededCount,
              failed: failed.length,
            }) + (detail ? ` — ${detail}` : '')
          )
        } else {
          toast.error(detail || t('Some accounts failed'))
        }
      } else {
        toast.success(
          results.length > 1
            ? t('Done ({{count}})', { count: results.length })
            : t('Done')
        )
      }
      await load()
    } catch (error) {
      handleServerError(error, t('The action failed'))
    } finally {
      setKeyBusy(key, false)
    }
  }

  const download = async () => {
    setKeyBusy('export', true)
    try {
      const blob = await exportUpstreamAccounts()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `upstream-accounts-${new Date().toISOString().slice(0, 10)}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      handleServerError(error, t('The action failed'))
    } finally {
      setKeyBusy('export', false)
    }
  }

  const upload = async () => {
    setKeyBusy('import', true)
    try {
      const parsed = JSON.parse(importText)
      const body = await importUpstreamAccounts(parsed)
      const results =
        isRecord(body) && isRecord(body.data) && Array.isArray(body.data.items)
          ? body.data.items
          : []
      const failed = results.filter((item) => isRecord(item) && item.ok !== true)
      if (failed.length) {
        const first = failed[0]
        toast.error(
          (isRecord(first) && text(first.message)) || t('Some accounts failed')
        )
      } else {
        toast.success(t('Done'))
        setImportOpen(false)
        setImportText('')
      }
      await load()
    } catch (error) {
      handleServerError(error, t('The import file is not valid JSON'))
    } finally {
      setKeyBusy('import', false)
    }
  }

  const resetLoginState = () => {
    setLoginFlow('')
    setLoginStep(null)
    setLoginFields({})
    setLoginPasteOpen(false)
    setReloginTarget(null)
  }

  const applyLoginStep = useCallback(
    (step: UpstreamLoginStep | undefined, openPage?: boolean) => {
      if (!step) return
      setLoginStep(step)
      if (openPage) {
        if (step.type === 'device' && step.verification_uri) {
          window.open(step.verification_uri, '_blank', 'noreferrer')
        } else if (step.type === 'redirect' && step.url) {
          window.open(step.url, '_blank', 'noreferrer')
        }
      }
      if (step.type === 'done') {
        toast.success(t('Done'))
        setLoginFlow('')
        setLoginStep(null)
        setLoginOpen(false)
        setReloginTarget(null)
        void load()
      }
    },
    [load, t]
  )

  const startLoginWith = useCallback(
    async (plugin: string, baseURL: string) => {
      setLoginBusy(true)
      setLoginPasteOpen(false)
      try {
        const body = await startUpstreamAccountLogin({
          plugin,
          base_url: baseURL.trim() || undefined,
        })
        if (isRecord(body) && isRecord(body.data)) {
          setLoginFlow(text(body.data.flow))
          applyLoginStep(body.data.step as UpstreamLoginStep, true)
        }
      } catch (error) {
        handleServerError(error, t('The action failed'))
      } finally {
        setLoginBusy(false)
      }
    },
    [applyLoginStep, t]
  )

  const openAddDialog = () => {
    resetLoginState()
    setLoginPlugin(pluginFilter === 'all' ? 'workbuddy' : pluginFilter)
    setLoginBaseURL('')
    setLoginOpen(true)
  }

  const reloginAccount = (account: UpstreamAccount) => {
    resetLoginState()
    setReloginTarget(account)
    setLoginPlugin(account.plugin)
    setLoginBaseURL(account.base_url || '')
    setLoginOpen(true)
    void startLoginWith(account.plugin, account.base_url || '')
  }

  const continueLoginWithFlow = useCallback(
    async (flow: string, input: Record<string, unknown>, openPage?: boolean) => {
      setLoginBusy(true)
      try {
        const body = await continueUpstreamAccountLogin({ flow, input })
        if (isRecord(body) && isRecord(body.data)) {
          applyLoginStep(body.data.step as UpstreamLoginStep, openPage)
        }
      } catch (error) {
        handleServerError(error, t('The action failed'))
      } finally {
        setLoginBusy(false)
      }
    },
    [applyLoginStep, t]
  )

  const continueLogin = async (input: Record<string, unknown>) => {
    if (!loginFlow) return
    await continueLoginWithFlow(loginFlow, input, true)
  }

  // Poll browser login automatically while open
  const loginStepType = loginStep?.type
  const loginStepInterval = loginStep?.interval
  const loginStepUserCode = loginStep?.user_code
  useEffect(() => {
    if (!loginOpen || !loginFlow) return
    if (
      loginStepType !== 'device' &&
      loginStepType !== 'pending' &&
      loginStepType !== 'redirect'
    ) {
      return
    }
    const interval = Math.max(2, Number(loginStepInterval) || 3)
    let cancelled = false
    const timer = window.setInterval(() => {
      if (cancelled) return
      void continueLoginWithFlow(loginFlow, { poll: true }, false)
    }, interval * 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [
    continueLoginWithFlow,
    loginOpen,
    loginFlow,
    loginStepType,
    loginStepInterval,
    loginStepUserCode,
  ])

  const openBindPopover = async (account: UpstreamAccount) => {
    setBindPopoverAccountId(account.id)
    setBindChannels([])
    setBindChannelsLoading(true)
    try {
      const body = await listUpstreamAccountChannels(
        account.plugin,
        account.realm
      )
      const list =
        isRecord(body) && isRecord(body.data) && Array.isArray(body.data.items)
          ? body.data.items
          : []
      setBindChannels(
        list.filter(isRecord).map((channel) => {
          const boundIds = Array.isArray(channel.bound_account_ids)
            ? channel.bound_account_ids
                .map((id) => number(id))
                .filter((id) => id > 0)
            : []
          const boundAccounts = Array.isArray(channel.bound_accounts)
            ? channel.bound_accounts
                .filter(isRecord)
                .map((b) => ({ id: number(b.id), label: text(b.label) }))
            : []
          return {
            id: number(channel.id),
            name: text(channel.name),
            plugin: text(channel.plugin),
            realm: text(channel.realm) || undefined,
            status: number(channel.status) || undefined,
            priority:
              typeof channel.priority === 'number'
                ? channel.priority
                : undefined,
            group: text(channel.group) || undefined,
            bound_count: number(channel.bound_count) || boundIds.length,
            bound_account_ids: boundIds,
            bound_accounts: boundAccounts,
            bound_account_id: number(channel.bound_account_id) || undefined,
            bound_account_label: text(channel.bound_account_label) || undefined,
          }
        })
      )
    } catch (error) {
      handleServerError(error, t('The action failed'))
    } finally {
      setBindChannelsLoading(false)
    }
  }

  const handleBindChannel = async (
    account: UpstreamAccount,
    channel: BindableChannel
  ) => {
    const key = `bind-${account.id}-${channel.id}`
    setKeyBusy(key, true)
    try {
      await bindUpstreamAccount({
        account_id: account.id,
        channel_id: channel.id,
      })
      toast.success(
        t('Bound to {{name}}', { name: channel.name || `#${channel.id}` })
      )
      setBindPopoverAccountId(null)
      await load()
    } catch (error) {
      handleServerError(error, t('Binding failed'))
    } finally {
      setKeyBusy(key, false)
    }
  }

  const openEditDialog = (account: UpstreamAccount) => {
    setEditTarget(account)
    setEditLabel(account.label)
    setEditProxy(account.proxy)
    setEditBaseURL(account.base_url)
  }

  const saveEdit = async () => {
    if (!editTarget) return
    const key = `edit-${editTarget.id}`
    setKeyBusy(key, true)
    try {
      await updateUpstreamAccount({
        account_id: editTarget.id,
        label: editLabel,
        proxy: editProxy,
        base_url: editBaseURL,
      })
      toast.success(t('Done'))
      setEditTarget(null)
      await load()
    } catch (error) {
      handleServerError(error, t('The action failed'))
    } finally {
      setKeyBusy(key, false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    await run(`delete-${target.id}`, () =>
      deleteUpstreamAccount({ account_id: target.id })
    )
  }

  const copyAccountId = async (accountId: string) => {
    try {
      await navigator.clipboard.writeText(accountId)
      toast.success(t('Copied'))
    } catch {
      // ignore clipboard errors
    }
  }

  // Summary metrics
  const stats = useMemo(() => {
    let healthy = 0
    let issues = 0
    let totalCredits = 0
    let totalTodayUsed = 0
    let workbuddyCount = 0
    let traeCount = 0
    let qoderCount = 0
    for (const item of items) {
      if (item.plugin === 'workbuddy') workbuddyCount++
      else if (item.plugin === 'trae') traeCount++
      else if (item.plugin === 'qoder') qoderCount++
      if (hasIssue(item)) issues++
      else if (item.status === 'enabled') healthy++
      const rem = remainingCreditsOf(item)
      if (rem !== null) totalCredits += rem
      if (item.today_used > 0) totalTodayUsed += item.today_used
    }
    return {
      total: items.length,
      healthy,
      issues,
      totalCredits,
      totalTodayUsed,
      workbuddyCount,
      traeCount,
      qoderCount,
    }
  }, [items])

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (pluginFilter !== 'all' && item.plugin !== pluginFilter) return false
      if (statusFilter === 'enabled' && (item.status !== 'enabled' || hasIssue(item))) {
        return false
      }
      if (statusFilter === 'issues' && !hasIssue(item)) return false
      if (statusFilter === 'unbound' && item.bindings.length > 0) return false
      if (q) {
        const hay = [
          item.label,
          item.account_id,
          item.plugin,
          ...item.bindings.map((b) => `${b.channel_name} #${b.channel_id}`),
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [items, pluginFilter, statusFilter, query])

  const toggleDetails = (id: number) => {
    setExpandedDetails((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const selectedItems = useMemo(
    () => items.filter((item) => selectedAccountIds.includes(item.id)),
    [items, selectedAccountIds]
  )

  // Every channel bound to at least one selected account, deduplicated: two
  // selected accounts may share a channel.
  const selectedChannels = useMemo(() => {
    const byId = new Map<number, string>()
    for (const account of selectedItems) {
      for (const binding of account.bindings) {
        if (!byId.has(binding.channel_id)) {
          byId.set(binding.channel_id, binding.channel_name)
        }
      }
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name: name || `#${id}` }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [selectedItems])

  const selectedChannelIds = useMemo(
    () => selectedChannels.map((channel) => channel.id),
    [selectedChannels]
  )

  const toggleSelected = (id: number, checked: boolean) => {
    setSelectedAccountIds((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id]
      return prev.filter((item) => item !== id)
    })
  }

  const allVisibleSelected =
    filteredItems.length > 0 &&
    filteredItems.every((item) => selectedAccountIds.includes(item.id))
  const someVisibleSelected =
    !allVisibleSelected &&
    filteredItems.some((item) => selectedAccountIds.includes(item.id))

  const toggleSelectAllVisible = (checked: boolean) => {
    const visibleIds = filteredItems.map((item) => item.id)
    setSelectedAccountIds((prev) => {
      if (!checked) return prev.filter((id) => !visibleIds.includes(id))
      const next = new Set(prev)
      for (const id of visibleIds) next.add(id)
      return [...next]
    })
  }

  const openBatchSyncDialog = () => {
    if (selectedChannelIds.length === 0) {
      toast.error(t('The selected accounts have no bound channel'))
      return
    }
    setBatchSyncOpen(true)
  }

  const openChannelDrawer = async (channelId: number, fallbackName: string) => {
    try {
      const res = await getChannel(channelId)
      if (res.data) {
        setEditingChannel(res.data)
      } else {
        setEditingChannel({ id: channelId, name: fallbackName } as Channel)
      }
    } catch {
      setEditingChannel({ id: channelId, name: fallbackName } as Channel)
    }
    setChannelDrawerOpen(true)
  }

  const confirmUnbind = async () => {
    if (!unbindTarget) return
    const { account, channelId } = unbindTarget
    setUnbindTarget(null)
    await run(`unbind-${account.id}-${channelId}`, () =>
      unbindUpstreamAccount({
        account_id: account.id,
        channel_id: channelId,
      })
    )
  }

  return (
    <TooltipProvider delay={200}>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Upstream accounts')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button
            variant='outline'
            size='sm'
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? <Spinner className='size-3.5' /> : <RefreshCw className='size-3.5' />}
            {t('Refresh')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={isBusy('balance-all') || items.length === 0}
            onClick={() =>
              void run('balance-all', () => refreshUpstreamBalances({}))
            }
          >
            {isBusy('balance-all') ? (
              <Spinner className='size-3.5' />
            ) : (
              <Coins className='size-3.5' />
            )}
            {t('Refresh all balances')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={isBusy('checkin-all') || items.length === 0}
            onClick={() =>
              void run('checkin-all', () => checkInUpstreamAccounts({}))
            }
          >
            {isBusy('checkin-all') ? (
              <Spinner className='size-3.5' />
            ) : (
              <CalendarCheck className='size-3.5' />
            )}
            {t('Check in all')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant='outline' size='icon-sm' aria-label={t('More')} />
              }
            >
              <MoreHorizontal className='size-4' />
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-44'>
              <DropdownMenuItem
                disabled={isBusy('export') || items.length === 0}
                onSelect={() => void download()}
              >
                <Download className='size-3.5' />
                {t('Export accounts')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setImportOpen(true)}>
                <Upload className='size-3.5' />
                {t('Import accounts')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size='sm' onClick={openAddDialog}>
            <Plus className='size-3.5' />
            {t('Add account')}
          </Button>
        </SectionPageLayout.Actions>

        <SectionPageLayout.Content>
          <UpstreamScheduleBar
            schedule={schedule}
            items={items}
            scheduleBusy={scheduleBusy}
            onSaveSchedule={saveSchedule}
            serverAddress={serverAddress}
            serverAddressDraft={serverAddressDraft}
            serverAddressBusy={serverAddressBusy}
            onServerAddressDraftChange={setServerAddressDraft}
            onSaveServerAddress={saveServerAddress}
          />

          {/* Summary strip */}
          <div className='mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4'>
            <button
              type='button'
              onClick={() => setStatusFilter('all')}
              className={cn(
                'bg-card hover:bg-muted/40 flex flex-col gap-1 rounded-lg border px-3.5 py-2.5 text-left transition-colors',
                statusFilter === 'all' && 'ring-primary/40 ring-1'
              )}
            >
              <span className='text-muted-foreground text-xs'>
                {t('Total accounts')}
              </span>
              <div className='flex items-baseline gap-2'>
                <span className='text-xl font-semibold tabular-nums'>
                  {stats.total}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {t('Healthy')} {stats.healthy}
                </span>
              </div>
            </button>

            <button
              type='button'
              onClick={() =>
                setStatusFilter((prev) => (prev === 'issues' ? 'all' : 'issues'))
              }
              className={cn(
                'bg-card hover:bg-muted/40 flex flex-col gap-1 rounded-lg border px-3.5 py-2.5 text-left transition-colors',
                statusFilter === 'issues' && 'ring-warning/60 ring-1'
              )}
            >
              <span className='text-muted-foreground flex items-center gap-1 text-xs'>
                <ShieldAlert
                  className={cn(
                    'size-3.5',
                    stats.issues > 0
                      ? 'text-amber-500'
                      : 'text-muted-foreground'
                  )}
                />
                {t('Needs attention')}
              </span>
              <div className='flex items-baseline gap-2'>
                <span
                  className={cn(
                    'text-xl font-semibold tabular-nums',
                    stats.issues > 0 && 'text-amber-600 dark:text-amber-400'
                  )}
                >
                  {stats.issues}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {t('Issues')}
                </span>
              </div>
            </button>

            <div className='bg-card flex flex-col gap-1 rounded-lg border px-3.5 py-2.5'>
              <span className='text-muted-foreground text-xs'>
                {t('Total credits')}
              </span>
              <span className='text-xl font-semibold tabular-nums'>
                {fmtCredits(stats.totalCredits)}
              </span>
            </div>

            <div className='bg-card flex flex-col gap-1 rounded-lg border px-3.5 py-2.5'>
              <span className='text-muted-foreground text-xs'>
                {t('Used today')}
              </span>
              <span className='text-xl font-semibold tabular-nums'>
                {stats.totalTodayUsed > 0 ? fmtCredits(stats.totalTodayUsed) : '0'}
              </span>
            </div>
          </div>

          {/* Filter toolbar */}
          <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='bg-muted/50 inline-flex items-center rounded-lg border p-0.5 text-xs'>
                {(
                  [
                    ['all', `${t('All')} (${stats.total})`],
                    ['workbuddy', `WorkBuddy (${stats.workbuddyCount})`],
                    ['trae', `Trae (${stats.traeCount})`],
                    ['qoder', `Qoder (${stats.qoderCount})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type='button'
                    onClick={() => setPluginFilter(key)}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition-colors',
                      pluginFilter === key
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className='bg-muted/50 inline-flex items-center rounded-lg border p-0.5 text-xs'>
                {(
                  [
                    ['all', t('All')],
                    ['enabled', t('Healthy')],
                    ['issues', t('Issues')],
                    ['unbound', t('Unbound')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type='button'
                    onClick={() => setStatusFilter(key)}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition-colors',
                      statusFilter === key
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className='relative w-full sm:w-64'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('Search label, account ID, or channel')}
                className='h-8 pl-8 pr-7 text-xs'
              />
              {query && (
                <button
                  type='button'
                  onClick={() => setQuery('')}
                  className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2'
                  aria-label={t('Clear')}
                >
                  <X className='size-3.5' />
                </button>
              )}
            </div>
          </div>

          {/* Batch bar appears only with a selection, so the browse state stays clean. */}
          {selectedAccountIds.length > 0 && (
            <UpstreamBulkBar
              selectedAccounts={selectedItems}
              selectedChannelCount={selectedChannelIds.length}
              isBusy={isBusy}
              run={run}
              onOpenBatchSync={openBatchSyncDialog}
              onOpenCreatePoolChannel={() => setPoolChannelDialogOpen(true)}
              onClearSelection={() => setSelectedAccountIds([])}
            />
          )}

          {/* Accounts table (8 columns) */}
          <div className='overflow-x-auto rounded-lg border'>
            <table className='w-full text-sm'>
              <thead>
                <tr className='bg-muted/30 border-b text-left text-xs'>
                  <th className='w-9 px-3 py-2.5 font-medium'>
                    <Checkbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      aria-label={t('Select all visible accounts')}
                      onCheckedChange={(value) =>
                        toggleSelectAllVisible(Boolean(value))
                      }
                    />
                  </th>
                  <th className='px-3 py-2.5 font-medium'>{t('Account')}</th>
                  <th className='px-3 py-2.5 font-medium'>
                    {t('Credits')} / {t('Used today')}
                  </th>
                  <th className='px-3 py-2.5 font-medium'>{t('Check-in')}</th>
                  <th className='px-3 py-2.5 font-medium'>{t('Credential')}</th>
                  <th className='px-3 py-2.5 font-medium'>{t('Bindings')}</th>
                  <th className='px-3 py-2.5 font-medium'>{t('Status')}</th>
                  <th className='px-3 py-2.5 text-right font-medium'>
                    {t('Actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.length === 0 ? (
                  <tr>
                    <td
                      className='text-muted-foreground h-28 px-3 text-center'
                      colSpan={8}
                    >
                      {loading && (
                        <span className='inline-flex items-center gap-2'>
                          <Spinner className='size-4' />
                          {t('Loading...')}
                        </span>
                      )}
                      {!loading &&
                        (items.length === 0
                          ? t('No plugin account yet')
                          : t('No matching accounts'))}
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((account) => {
                    const details = account.balance.details ?? []
                    const isExpanded = expandedDetails.includes(account.id)
                    const remain = remainingCreditsOf(account)
                    const modelCooldowns = Object.entries(
                      account.model_cooldowns ?? {}
                    )
                    const accountCooling =
                      account.cooldown_until > Math.floor(Date.now() / 1000)
                    const anyCooldown = accountCooling || modelCooldowns.length > 0
                    const isSwitchChecked =
                      account.status === 'enabled' || account.status === 'cooling'
                    const switchDisabled =
                      account.needs_login || isBusy(`status-${account.id}`)
                    const checkinInfo = checkinCellSummary(
                      account,
                      schedule.checkin_max_attempts,
                      t
                    )
                    const hasCredentialExpiry =
                      account.expires_at > 0 && account.expires_at < 4102444800

                    return (
                      <Fragment key={account.id}>
                        <tr className='hover:bg-muted/20 border-b align-top transition-colors last:border-0'>
                          {/* 0. Selection */}
                          <td className='px-3 py-2.5'>
                            <Checkbox
                              checked={selectedAccountIds.includes(account.id)}
                              aria-label={t('Select account')}
                              onCheckedChange={(value) =>
                                toggleSelected(account.id, Boolean(value))
                              }
                            />
                          </td>
                          {/* 1. Account */}
                          <td className='px-3 py-2.5'>
                            <div className='flex items-center gap-1.5'>
                              <Badge
                                variant='outline'
                                className={cn(
                                  'h-4.5 px-1.5 text-[11px]',
                                  pluginBadgeClass(account.plugin)
                                )}
                              >
                                {pluginDisplayName(account.plugin)}
                              </Badge>
                              {account.realm && (
                                <Badge
                                  variant='outline'
                                  className={cn(
                                    'h-4.5 px-1.5 text-[10px] font-medium',
                                    account.realm === 'intl'
                                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                      : 'border-muted-foreground/30 bg-muted/50 text-muted-foreground'
                                  )}
                                >
                                  {account.realm === 'intl' ? 'INTL' : 'CN'}
                                </Badge>
                              )}
                              <span className='font-medium'>
                                {displayLabel(account)}
                              </span>
                              {(account.proxy || account.base_url) && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className='text-muted-foreground inline-flex items-center' />
                                    }
                                  >
                                    <Globe className='size-3.5' />
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <div className='space-y-0.5'>
                                      {account.proxy && (
                                        <div>Proxy: {account.proxy}</div>
                                      )}
                                      {account.base_url && (
                                        <div>Base URL: {account.base_url}</div>
                                      )}
                                    </div>
                                  </TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                            <button
                              type='button'
                              onClick={() => void copyAccountId(account.account_id)}
                              title={account.account_id}
                              className='text-muted-foreground hover:text-foreground mt-0.5 inline-flex max-w-44 items-center gap-1 font-mono text-[11px] transition-colors'
                            >
                              <span className='truncate'>{account.account_id}</span>
                              <Copy className='size-3 shrink-0 opacity-60' />
                            </button>
                          </td>

                          {/* 2. Credits / Used today */}
                          <td className='px-3 py-2.5'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              {account.balance.error ? (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <Badge variant='destructive' className='cursor-help' />
                                    }
                                  >
                                    {t('Error')}
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {account.balance.error}
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                <span className='font-semibold tabular-nums'>
                                  {remain !== null ? fmtCredits(remain) : '-'}
                                </span>
                              )}
                              {account.balance.reset_at > 0 && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={<Badge variant='warning' />}
                                  >
                                    {humanExpiry(account.balance.reset_at, t)}
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {t('Expires')}:{' '}
                                    {formatTimestampToDate(account.balance.reset_at)}
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {details.length > 0 && (
                                <button
                                  type='button'
                                  onClick={() => toggleDetails(account.id)}
                                  className='text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 text-xs transition-colors'
                                >
                                  {isExpanded ? (
                                    <ChevronDown className='size-3.5' />
                                  ) : (
                                    <ChevronRight className='size-3.5' />
                                  )}
                                  {details.length}
                                </button>
                              )}
                            </div>
                            <div className='text-muted-foreground mt-0.5 flex flex-wrap items-center gap-2 text-xs tabular-nums'>
                              <span>
                                {t('Used today')}:{' '}
                                {account.today_used > 0
                                  ? fmtCredits(account.today_used)
                                  : '0'}
                              </span>
                              {account.balance.updated_at > 0 && (
                                <span
                                  title={formatTimestampToDate(
                                    account.balance.updated_at
                                  )}
                                  className='opacity-75'
                                >
                                  {t('Updated')}{' '}
                                  {new Date(
                                    account.balance.updated_at * 1000
                                  ).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 3. Check-in */}
                          <td className='px-3 py-2.5'>
                            {checkinInfo.unsupported ? (
                              <span className='text-muted-foreground text-xs'>-</span>
                            ) : (
                              <>
                                <div className='flex flex-wrap items-center gap-1'>
                                  {checkinInfo.tooltip ? (
                                    <Tooltip>
                                      <TooltipTrigger
                                        render={
                                          <Badge
                                            variant={checkinInfo.variant}
                                            className='cursor-help'
                                          />
                                        }
                                      >
                                        {checkinInfo.label}
                                      </TooltipTrigger>
                                      <TooltipContent>
                                        {checkinInfo.tooltip}
                                      </TooltipContent>
                                    </Tooltip>
                                  ) : (
                                    <Badge variant={checkinInfo.variant}>
                                      {checkinInfo.label}
                                    </Badge>
                                  )}
                                </div>
                                {checkinInfo.subline && (
                                  <div className='text-muted-foreground mt-0.5 max-w-44 truncate text-xs'>
                                    <span
                                      className={cn(
                                        checkinInfo.sublineDestructive &&
                                          'text-destructive'
                                      )}
                                      title={checkinInfo.tooltip || checkinInfo.subline}
                                    >
                                      {checkinInfo.subline}
                                    </span>
                                  </div>
                                )}
                              </>
                            )}
                          </td>

                          {/* 4. Credential */}
                          <td className='px-3 py-2.5 text-xs'>
                            {account.needs_login && (
                              <Badge variant='destructive'>
                                {t('Login required')}
                              </Badge>
                            )}
                            {!account.needs_login && hasCredentialExpiry && (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <span className='cursor-default tabular-nums' />
                                  }
                                >
                                  {humanExpiry(account.expires_at, t)}
                                </TooltipTrigger>
                                <TooltipContent>
                                  {formatTimestampToDate(account.expires_at)}
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {!account.needs_login && !hasCredentialExpiry && (
                              <span className='text-muted-foreground'>
                                {t('No expiry')}
                              </span>
                            )}
                          </td>

                          {/* 5. Bindings */}
                          <td className='px-3 py-2.5'>
                            <div className='flex flex-wrap items-center gap-1'>
                              {account.bindings.map((binding) => {
                                const unbindKey = `unbind-${account.id}-${binding.channel_id}`
                                const channelLabel =
                                  binding.channel_name ||
                                  `#${binding.channel_id}`
                                return (
                                  <Badge
                                    key={binding.channel_id}
                                    variant='secondary'
                                    className='gap-1 pr-1'
                                  >
                                    <button
                                      type='button'
                                      className='cursor-pointer hover:underline'
                                      title={t('Edit channel')}
                                      onClick={() =>
                                        void openChannelDrawer(
                                          binding.channel_id,
                                          channelLabel
                                        )
                                      }
                                    >
                                      {channelLabel}
                                    </button>
                                    <button
                                      type='button'
                                      disabled={isBusy(unbindKey)}
                                      aria-label={t('Unbind')}
                                      className='hover:bg-foreground/10 inline-flex size-3.5 cursor-pointer items-center justify-center rounded-full'
                                      onClick={() =>
                                        setUnbindTarget({
                                          account,
                                          channelId: binding.channel_id,
                                          channelName: channelLabel,
                                        })
                                      }
                                    >
                                      {isBusy(unbindKey) ? (
                                        <Spinner className='size-2.5' />
                                      ) : (
                                        <X className='size-2.5' />
                                      )}
                                    </button>
                                  </Badge>
                                )
                              })}

                              <Popover
                                open={bindPopoverAccountId === account.id}
                                onOpenChange={(open) => {
                                  if (open) {
                                    void openBindPopover(account)
                                  } else if (
                                    bindPopoverAccountId === account.id
                                  ) {
                                    setBindPopoverAccountId(null)
                                  }
                                }}
                              >
                                <PopoverTrigger
                                  render={
                                    <Button
                                      variant='ghost'
                                      size='xs'
                                      className='text-muted-foreground h-5 gap-0.5 px-1.5 text-xs'
                                    />
                                  }
                                >
                                  <Link2 className='size-3' />
                                  {account.bindings.length === 0
                                    ? t('Bind')
                                    : '+'}
                                </PopoverTrigger>
                                <PopoverContent
                                  align='start'
                                  className='w-72 p-2'
                                >
                                  <div className='mb-1.5 px-1.5 text-xs font-medium'>
                                    {t('Select a channel')} (
                                    {pluginDisplayName(account.plugin)}
                                    {account.realm
                                      ? ` · ${account.realm === 'intl' ? 'INTL' : 'CN'}`
                                      : ''}
                                    )
                                  </div>
                                  {bindChannelsLoading && (
                                    <div className='text-muted-foreground flex items-center justify-center gap-2 py-4 text-xs'>
                                      <Spinner className='size-3.5' />
                                      {t('Loading...')}
                                    </div>
                                  )}
                                  {!bindChannelsLoading &&
                                    bindChannels.length === 0 && (
                                      <div className='text-muted-foreground py-3 text-center text-xs'>
                                        {t('No bindable channel for this plugin')}
                                      </div>
                                    )}
                                  {!bindChannelsLoading &&
                                    bindChannels.length > 0 && (
                                      <div className='max-h-56 space-y-0.5 overflow-y-auto'>
                                        {bindChannels.map((channel) => {
                                          const boundIds =
                                            channel.bound_account_ids ??
                                            (channel.bound_account_id
                                              ? [channel.bound_account_id]
                                              : [])
                                          const boundHere = boundIds.includes(
                                            account.id
                                          )
                                          const boundCount =
                                            channel.bound_count ??
                                            boundIds.length
                                          const bindKey = `bind-${account.id}-${channel.id}`
                                          const channelBusy = isBusy(bindKey)
                                          return (
                                            <button
                                              key={channel.id}
                                              type='button'
                                              disabled={boundHere || channelBusy}
                                              onClick={() =>
                                                void handleBindChannel(
                                                  account,
                                                  channel
                                                )
                                              }
                                              className={cn(
                                                'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                                boundHere
                                                  ? 'cursor-default opacity-55'
                                                  : 'hover:bg-accent hover:text-accent-foreground cursor-pointer'
                                              )}
                                            >
                                              <span className='flex min-w-0 items-center gap-1.5 truncate font-medium'>
                                                <span className='truncate'>
                                                  {channel.name} (#{channel.id})
                                                </span>
                                                {channel.realm && (
                                                  <Badge
                                                    variant='outline'
                                                    className={cn(
                                                      'h-4 shrink-0 px-1 text-[10px] font-medium',
                                                      channel.realm === 'intl'
                                                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                                        : 'border-muted-foreground/30 bg-muted/50 text-muted-foreground'
                                                    )}
                                                  >
                                                    {channel.realm === 'intl'
                                                      ? 'INTL'
                                                      : 'CN'}
                                                  </Badge>
                                                )}
                                              </span>
                                              <span className='flex shrink-0 items-center gap-1'>
                                                {channelBusy && (
                                                  <Spinner className='size-3 shrink-0' />
                                                )}
                                                {!channelBusy && boundHere ? (
                                                  <span className='text-muted-foreground text-[11px]'>
                                                    {t('Already bound')}
                                                  </span>
                                                ) : (
                                                  <Badge
                                                    variant='outline'
                                                    className='h-4 px-1 text-[10px] font-normal tabular-nums'
                                                  >
                                                    {t('{{count}} bound', {
                                                      count: boundCount,
                                                    })}
                                                  </Badge>
                                                )}
                                              </span>
                                            </button>
                                          )
                                        })}
                                      </div>
                                    )}
                                </PopoverContent>
                              </Popover>
                            </div>
                          </td>

                          {/* 6. Status & Cooldowns */}
                          <td className='px-3 py-2.5'>
                            <div className='flex items-center gap-2'>
                              <Switch
                                size='sm'
                                checked={isSwitchChecked}
                                disabled={switchDisabled}
                                onCheckedChange={(checked) =>
                                  void run(`status-${account.id}`, () =>
                                    updateUpstreamAccountStatus({
                                      account_id: account.id,
                                      status: checked ? 'enabled' : 'disabled',
                                    })
                                  )
                                }
                              />
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Badge
                                      variant={statusBadgeVariant(account.status)}
                                      className={
                                        account.disabled_reason
                                          ? 'cursor-help'
                                          : undefined
                                      }
                                    />
                                  }
                                >
                                  {statusBadgeLabel(account, t)}
                                </TooltipTrigger>
                                {account.disabled_reason && (
                                  <TooltipContent>
                                    {account.disabled_reason}
                                  </TooltipContent>
                                )}
                              </Tooltip>
                            </div>

                            {anyCooldown && (
                              <div className='mt-1.5 flex flex-wrap gap-1'>
                                {accountCooling && (
                                  <Badge
                                    variant='warning'
                                    className='gap-1 pr-1 text-[11px]'
                                    title={t('Click to clear cooldown')}
                                  >
                                    <span>
                                      {t('Cooling')}{' '}
                                      {modelCooldownText(account.cooldown_until)}
                                    </span>
                                    <button
                                      type='button'
                                      disabled={isBusy(`cool-${account.id}`)}
                                      aria-label={t('Clear cooldown')}
                                      className='hover:bg-foreground/10 inline-flex size-3.5 items-center justify-center rounded-full'
                                      onClick={() =>
                                        void run(`cool-${account.id}`, () =>
                                          clearUpstreamAccountCooldown({
                                            account_id: account.id,
                                          })
                                        )
                                      }
                                    >
                                      <X className='size-2.5' />
                                    </button>
                                  </Badge>
                                )}
                                {modelCooldowns.map(([model, until]) => {
                                  const coolKey = `cool-${account.id}-${model}`
                                  return (
                                    <Badge
                                      key={model}
                                      variant='warning'
                                      className='gap-1 pr-1 text-[11px]'
                                      title={`${t('Recovers')}: ${formatTimestampToDate(until)} · ${t('Click to clear cooldown')}`}
                                    >
                                      <span>
                                        {model} · {modelCooldownText(until)}
                                      </span>
                                      <button
                                        type='button'
                                        disabled={isBusy(coolKey)}
                                        aria-label={t('Clear cooldown')}
                                        className='hover:bg-foreground/10 inline-flex size-3.5 items-center justify-center rounded-full'
                                        onClick={() =>
                                          void run(coolKey, () =>
                                            clearUpstreamAccountCooldown({
                                              account_id: account.id,
                                              model,
                                            })
                                          )
                                        }
                                      >
                                        {isBusy(coolKey) ? (
                                          <Spinner className='size-2.5' />
                                        ) : (
                                          <X className='size-2.5' />
                                        )}
                                      </button>
                                    </Badge>
                                  )
                                })}
                              </div>
                            )}
                          </td>

                          {/* 7. Actions */}
                          <td className='px-3 py-2.5 text-right'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              {account.needs_login && (
                                <Button
                                  size='xs'
                                  onClick={() => reloginAccount(account)}
                                >
                                  <LogIn className='size-3' />
                                  {t('Re-login')}
                                </Button>
                              )}

                              {account.balance_supported && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <Button
                                        variant='ghost'
                                        size='icon-sm'
                                        disabled={isBusy(
                                          `balance-${account.id}`
                                        )}
                                        aria-label={t('Refresh balance')}
                                        onClick={() =>
                                          void run(
                                            `balance-${account.id}`,
                                            () =>
                                              refreshUpstreamBalances({
                                                account_id: account.id,
                                              })
                                          )
                                        }
                                      />
                                    }
                                  >
                                    {isBusy(`balance-${account.id}`) ? (
                                      <Spinner className='size-3.5' />
                                    ) : (
                                      <Coins className='size-3.5' />
                                    )}
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {t('Refresh balance')}
                                  </TooltipContent>
                                </Tooltip>
                              )}

                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      variant='ghost'
                                      size='icon-sm'
                                      disabled={isBusy(`checkin-${account.id}`)}
                                      aria-label={t('Check in')}
                                      onClick={() =>
                                        void run(`checkin-${account.id}`, () =>
                                          checkInUpstreamAccounts({
                                            account_id: account.id,
                                          })
                                        )
                                      }
                                    />
                                  }
                                >
                                  {isBusy(`checkin-${account.id}`) ? (
                                    <Spinner className='size-3.5' />
                                  ) : (
                                    <CalendarCheck className='size-3.5' />
                                  )}
                                </TooltipTrigger>
                                <TooltipContent>{t('Check in')}</TooltipContent>
                              </Tooltip>

                              <DropdownMenu>
                                <DropdownMenuTrigger
                                  render={
                                    <Button
                                      variant='ghost'
                                      size='icon-sm'
                                      aria-label={t('Actions')}
                                    />
                                  }
                                >
                                  <MoreHorizontal className='size-4' />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align='end' className='w-44'>
                                  <DropdownMenuItem
                                    onSelect={() => reloginAccount(account)}
                                  >
                                    <LogIn className='size-3.5' />
                                    {t('Re-login')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onSelect={() => openEditDialog(account)}
                                  >
                                    <Pencil className='size-3.5' />
                                    {t('Edit account')}
                                  </DropdownMenuItem>
                                  {anyCooldown && (
                                    <DropdownMenuItem
                                      onSelect={() =>
                                        void run(`cool-${account.id}`, () =>
                                          clearUpstreamAccountCooldown({
                                            account_id: account.id,
                                          })
                                        )
                                      }
                                    >
                                      <RefreshCw className='size-3.5' />
                                      {t('Clear all cooldowns')}
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant='destructive'
                                    onSelect={() => setDeleteTarget(account)}
                                  >
                                    <Trash2 className='size-3.5' />
                                    {t('Delete')}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </td>
                        </tr>

                        {isExpanded && details.length > 0 && (
                          <tr className='bg-muted/25 border-b last:border-0'>
                            <td colSpan={8} className='px-4 py-2.5'>
                              <table className='w-full text-xs'>
                                <thead>
                                  <tr className='text-muted-foreground border-b text-left'>
                                    <th className='py-1.5 pr-3 font-medium'>
                                      {t('Package')}
                                    </th>
                                    <th className='py-1.5 pr-3 font-medium'>
                                      {t('Remaining')}
                                    </th>
                                    <th className='py-1.5 pr-3 font-medium'>
                                      {t('Used')} / {t('Total')}
                                    </th>
                                    <th className='py-1.5 pr-3 font-medium'>
                                      {t('Grant reason')}
                                    </th>
                                    <th className='py-1.5 font-medium'>
                                      {t('Deduction end')}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {details.map((row) => (
                                    <tr
                                      key={`${row.name}-${row.grant_reason}-${row.expires_at}-${row.size}`}
                                      className='border-b last:border-0'
                                    >
                                      <td className='py-1.5 pr-3'>
                                        <span>{row.name}</span>
                                        {row.in_use && (
                                          <Badge
                                            variant='secondary'
                                            className='ml-1.5 h-4 px-1.5 text-[10px]'
                                          >
                                            {t('In use')}
                                          </Badge>
                                        )}
                                        {row.expired && (
                                          <Badge
                                            variant='outline'
                                            className='ml-1.5 h-4 px-1.5 text-[10px]'
                                          >
                                            {t('Expired')}
                                          </Badge>
                                        )}
                                      </td>
                                      <td className='py-1.5 pr-3 font-medium tabular-nums'>
                                        {fmtCredits(row.remaining)}
                                      </td>
                                      <td className='text-muted-foreground py-1.5 pr-3 tabular-nums'>
                                        {fmtCredits(row.used)} /{' '}
                                        {fmtCredits(row.size)}
                                      </td>
                                      <td className='text-muted-foreground py-1.5 pr-3'>
                                        {row.grant_reason || '-'}
                                      </td>
                                      <td
                                        className='text-muted-foreground py-1.5'
                                        title={
                                          row.expires_at > 0 &&
                                          row.expires_at < 4102444800
                                            ? formatTimestampToDate(
                                                row.expires_at
                                              )
                                            : undefined
                                        }
                                      >
                                        {humanExpiry(row.expires_at, t)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {/* Add / Re-login Dialog */}
        <Dialog
          open={loginOpen}
          onOpenChange={(open) => {
            setLoginOpen(open)
            if (!open) resetLoginState()
          }}
        >
          <DialogContent className='sm:max-w-lg'>
            <DialogHeader>
              <DialogTitle>
                {reloginTarget
                  ? `${t('Re-login')} · ${displayLabel(reloginTarget)}`
                  : t('Add account')}
              </DialogTitle>
              <DialogDescription>
                {reloginTarget
                  ? t('Sign in again to refresh this account credential')
                  : t('Credentials live on the account, not on the channel.')}
              </DialogDescription>
            </DialogHeader>

            <div className='space-y-3'>
              <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
                <select
                  className='border-input bg-background h-8 rounded-lg border px-2 text-sm disabled:opacity-50'
                  value={loginPlugin}
                  onChange={(event) => setLoginPlugin(event.target.value)}
                  disabled={Boolean(loginFlow) || Boolean(reloginTarget)}
                >
                  <option value='workbuddy'>WorkBuddy</option>
                  <option value='trae'>Trae</option>
                  <option value='qoder'>Qoder</option>
                </select>
                <Input
                  className='h-8 sm:col-span-2'
                  value={loginBaseURL}
                  onChange={(event) => setLoginBaseURL(event.target.value)}
                  placeholder={t('Base URL (empty for the plugin default)')}
                  disabled={Boolean(loginFlow)}
                />
              </div>

              {!loginFlow && !reloginTarget && (
                <div className='flex justify-end'>
                  <Button
                    size='sm'
                    disabled={loginBusy}
                    onClick={() =>
                      void startLoginWith(loginPlugin, loginBaseURL)
                    }
                  >
                    {loginBusy && <Spinner className='size-3.5' />}
                    {t('Start login')}
                  </Button>
                </div>
              )}

              {loginBusy && !loginStep && (
                <div className='text-muted-foreground flex items-center gap-2 rounded-lg border p-3 text-xs'>
                  <Spinner className='size-4' />
                  {t('Loading...')}
                </div>
              )}

              {loginStep?.type === 'fields' && !loginPasteOpen && (
                <div className='bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg border p-3'>
                  <span className='text-muted-foreground w-full text-xs'>
                    {t('Choose how to add this account:')}
                  </span>
                  {loginStep.fields?.some((field) => field.name === 'realm') && (
                    <select
                      className='border-input bg-background h-8 rounded-lg border px-2 text-xs'
                      value={loginFields.realm || 'cn'}
                      onChange={(event) =>
                        setLoginFields((current) => ({
                          ...current,
                          realm: event.target.value,
                        }))
                      }
                    >
                      <option value='cn'>CN</option>
                      <option value='intl'>INTL</option>
                    </select>
                  )}
                  <Button
                    size='sm'
                    disabled={loginBusy}
                    onClick={() =>
                      void continueLogin({
                        fields: loginStep.fields?.some((field) => field.name === 'realm')
                          ? { realm: loginFields.realm || 'cn' }
                          : {},
                      })
                    }
                  >
                    {loginBusy && <Spinner className='size-3.5' />}
                    {t('Browser sign-in (recommended)')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => setLoginPasteOpen(true)}
                  >
                    {t('Paste a credential')}
                  </Button>
                </div>
              )}

              {loginStep?.type === 'fields' && loginPasteOpen && (
                <div className='space-y-2'>
                  {(loginStep.fields ?? []).map((field) => {
                    if (field.name === 'realm') {
                      return (
                        <select
                          key={field.name}
                          className='border-input bg-background h-8 w-full rounded-lg border px-2 text-xs'
                          value={loginFields.realm || 'cn'}
                          onChange={(event) =>
                            setLoginFields((current) => ({
                              ...current,
                              realm: event.target.value,
                            }))
                          }
                        >
                          <option value='cn'>CN</option>
                          <option value='intl'>INTL</option>
                        </select>
                      )
                    }
                    const placeholder =
                      field.label && typeof field.label === 'object'
                        ? String(
                            (field.label as Record<string, unknown>).zh ||
                              (field.label as Record<string, unknown>).en ||
                              field.name
                          )
                        : field.name
                    return (
                      <textarea
                        key={field.name}
                        className='border-input bg-background h-28 w-full rounded-lg border p-2.5 font-mono text-xs'
                        placeholder={placeholder}
                        value={loginFields[field.name] ?? ''}
                        onChange={(event) =>
                          setLoginFields((current) => ({
                            ...current,
                            [field.name]: event.target.value,
                          }))
                        }
                      />
                    )
                  })}
                  <div className='flex justify-end gap-2'>
                    <Button
                      variant='ghost'
                      size='sm'
                      onClick={() => setLoginPasteOpen(false)}
                    >
                      {t('Back')}
                    </Button>
                    <Button
                      size='sm'
                      disabled={loginBusy}
                      onClick={() => void continueLogin({ fields: loginFields })}
                    >
                      {loginBusy && <Spinner className='size-3.5' />}
                      {t('Import')}
                    </Button>
                  </div>
                </div>
              )}

              {loginStep?.type === 'device' && (
                <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className='font-mono text-base font-semibold tracking-wider'>
                      {loginStep.user_code}
                    </span>
                    <a
                      className='text-primary inline-flex items-center gap-1 text-xs underline'
                      href={loginStep.verification_uri}
                      target='_blank'
                      rel='noreferrer'
                    >
                      {t('Open the login page')}
                      <ExternalLink className='size-3' />
                    </a>
                  </div>
                  <div className='flex items-center justify-between text-xs'>
                    <span className='text-muted-foreground inline-flex items-center gap-1.5'>
                      <Spinner className='size-3.5' />
                      {t('Waiting for login')}
                    </span>
                    <Button
                      variant='outline'
                      size='xs'
                      disabled={loginBusy}
                      onClick={() => void continueLogin({ poll: true })}
                    >
                      {t('Check login')}
                    </Button>
                  </div>
                </div>
              )}

              {loginStep?.type === 'redirect' && (
                <div className='bg-muted/30 space-y-2 rounded-lg border p-3'>
                  <div className='flex items-center justify-between gap-2'>
                    <a
                      className='text-primary inline-flex items-center gap-1 text-xs underline'
                      href={loginStep.url}
                      target='_blank'
                      rel='noreferrer'
                    >
                      {t('Open the login page')}
                      <ExternalLink className='size-3' />
                    </a>
                    <Button
                      variant='outline'
                      size='xs'
                      disabled={loginBusy}
                      onClick={() => void continueLogin({ poll: true })}
                    >
                      {t('Check login')}
                    </Button>
                  </div>
                  <div className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'>
                    <Spinner className='size-3.5' />
                    {t('Waiting for login')}
                  </div>
                </div>
              )}

              {loginStep?.type === 'pending' && (
                <div className='text-muted-foreground bg-muted/30 flex items-center gap-2 rounded-lg border p-3 text-xs'>
                  <Spinner className='size-3.5' />
                  {t('Waiting for login')}
                </div>
              )}
            </div>

            <DialogFooter>
              <Button
                variant='outline'
                size='sm'
                onClick={() => {
                  setLoginOpen(false)
                  resetLoginState()
                }}
              >
                {t('Cancel')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Batch sync channel configuration dialog */}
        <ChannelBatchSyncDialog
          open={batchSyncOpen}
          onOpenChange={setBatchSyncOpen}
          targets={selectedChannels}
          onSuccess={() => void load()}
        />

        {/* One-click create pool or per-account channels */}
        <UpstreamPoolChannelDialog
          open={poolChannelDialogOpen}
          onOpenChange={setPoolChannelDialogOpen}
          accounts={selectedItems}
          onSuccess={load}
        />

        {/* Direct slide-over channel editor drawer */}
        <ChannelsProvider>
          <ChannelMutateDrawer
            open={channelDrawerOpen}
            onOpenChange={(open) => {
              setChannelDrawerOpen(open)
              if (!open) {
                setEditingChannel(null)
                void load()
              }
            }}
            currentRow={editingChannel}
          />
        </ChannelsProvider>

        {/* Unbind confirmation dialog */}
        <AlertDialog
          open={Boolean(unbindTarget)}
          onOpenChange={(open) => {
            if (!open) setUnbindTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('Unbind channel?')}</AlertDialogTitle>
              {unbindTarget && (
                <AlertDialogDescription>
                  {t(
                    'Remove {{account}} from channel {{channel}}? The account credential is kept.',
                    {
                      account: displayLabel(unbindTarget.account),
                      channel: unbindTarget.channelName,
                    }
                  )}
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction
                variant='destructive'
                onClick={() => void confirmUnbind()}
              >
                {t('Unbind')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Import Dialog */}
        <Dialog
          open={importOpen}
          onOpenChange={(open) => {
            setImportOpen(open)
            if (!open) setImportText('')
          }}
        >
          <DialogContent className='sm:max-w-lg'>
            <DialogHeader>
              <DialogTitle>{t('Import accounts')}</DialogTitle>
              <DialogDescription>
                {t('Paste the JSON exported from Export accounts')}
              </DialogDescription>
            </DialogHeader>

            <div className='space-y-2'>
              <div className='flex items-center gap-2'>
                <input
                  ref={fileInputRef}
                  type='file'
                  accept='.json,application/json'
                  className='hidden'
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (!file) return
                    void file.text().then((content) => setImportText(content))
                    event.target.value = ''
                  }}
                />
                <Button
                  variant='outline'
                  size='xs'
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className='size-3' />
                  {t('Upload JSON file')}
                </Button>
              </div>
              <textarea
                value={importText}
                onChange={(event) => setImportText(event.target.value)}
                placeholder={t('Paste the JSON exported from Export accounts')}
                className='border-input bg-background h-44 w-full rounded-lg border p-3 font-mono text-xs'
              />
            </div>

            <DialogFooter>
              <Button
                variant='outline'
                size='sm'
                onClick={() => {
                  setImportOpen(false)
                  setImportText('')
                }}
              >
                {t('Cancel')}
              </Button>
              <Button
                size='sm'
                disabled={isBusy('import') || !importText.trim()}
                onClick={() => void upload()}
              >
                {isBusy('import') && <Spinner className='size-3.5' />}
                {t('Import')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Edit Account Dialog */}
        <Dialog
          open={Boolean(editTarget)}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null)
          }}
        >
          <DialogContent className='sm:max-w-md'>
            <DialogHeader>
              <DialogTitle>{t('Edit account')}</DialogTitle>
              {editTarget && (
                <DialogDescription className='font-mono text-xs'>
                  {pluginDisplayName(editTarget.plugin)} · {editTarget.account_id}
                </DialogDescription>
              )}
            </DialogHeader>

            <div className='space-y-3'>
              <div className='space-y-1'>
                <label className='text-xs font-medium'>
                  {t('Account label')}
                </label>
                <Input
                  value={editLabel}
                  onChange={(event) => setEditLabel(event.target.value)}
                  placeholder={editTarget?.account_id.slice(0, 12)}
                />
              </div>
              <div className='space-y-1'>
                <label className='text-xs font-medium'>
                  {t('Proxy (optional)')}
                </label>
                <Input
                  value={editProxy}
                  onChange={(event) => setEditProxy(event.target.value)}
                  placeholder='http://127.0.0.1:7890'
                />
              </div>
              <div className='space-y-1'>
                <label className='text-xs font-medium'>
                  {t('Base URL (empty for the plugin default)')}
                </label>
                <Input
                  value={editBaseURL}
                  onChange={(event) => setEditBaseURL(event.target.value)}
                  placeholder={t('Base URL (empty for the plugin default)')}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                variant='outline'
                size='sm'
                onClick={() => setEditTarget(null)}
              >
                {t('Cancel')}
              </Button>
              <Button
                size='sm'
                disabled={!editTarget || isBusy(`edit-${editTarget.id}`)}
                onClick={() => void saveEdit()}
              >
                {editTarget && isBusy(`edit-${editTarget.id}`) && (
                  <Spinner className='size-3.5' />
                )}
                {t('Save')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Delete Confirmation Dialog */}
        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('Delete this account and its bindings?')}
              </AlertDialogTitle>
              {deleteTarget && (
                <AlertDialogDescription>
                  <span className='text-foreground font-medium'>
                    {displayLabel(deleteTarget)}
                  </span>
                  {deleteTarget.bindings.length > 0 && (
                    <span className='mt-1 block'>
                      {t(
                        'This will remove the account and unbind it from {{count}} channel(s).',
                        { count: deleteTarget.bindings.length }
                      )}{' '}
                      (
                      {deleteTarget.bindings
                        .map((b) => b.channel_name || `#${b.channel_id}`)
                        .join(', ')}
                      )
                    </span>
                  )}
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction
                variant='destructive'
                onClick={() => void confirmDelete()}
              >
                {t('Delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
    </TooltipProvider>
  )
}
