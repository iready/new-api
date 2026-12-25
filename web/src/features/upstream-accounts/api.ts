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
import { api } from '@/lib/api'

export type UpstreamPackageDetail = {
  name: string
  remaining: number
  used: number
  size: number
  unit: string
  expires_at: number
  grant_reason: string
  in_use: boolean
  expired: boolean
}

export type UpstreamAccountBalance = {
  amount: number
  currency: string
  used: number
  limit: number
  unit: string
  error: string
  updated_at: number
  reset_at: number
  details?: UpstreamPackageDetail[]
}

export type UpstreamAccountCheckin = {
  at: string
  state: string
  credits: number
  message?: string
}

export type UpstreamAccountBinding = {
  channel_id: number
  channel_name: string
  sort: number
}

export type UpstreamAccount = {
  id: number
  plugin: string
  realm?: string
  account_id: string
  label: string
  expires_at: number
  needs_login: boolean
  status: 'enabled' | 'disabled' | 'auto_disabled' | 'needs_login' | 'cooling'
  disabled_reason?: string
  disabled_time?: number
  cooldown_until: number
  model_cooldowns?: Record<string, number>
  checkin_due_at: number
  checkin_today_state?: 'unsupported' | 'checked' | 'pending' | 'retrying' | 'failed' | 'paused'
  checkin_attempts_today?: number
  checkin_next_at?: number
  base_url: string
  proxy: string
  balance_supported: boolean
  balance: UpstreamAccountBalance
  checkin: UpstreamAccountCheckin
  bindings: UpstreamAccountBinding[]
  today_used: number
}

export type UpstreamSchedule = {
  checkin_enabled: boolean
  checkin_start_hour: number
  checkin_end_hour: number
  checkin_max_attempts: number
  checkin_retry_minutes: number
  balance_enabled: boolean
  balance_interval_minutes: number
  last_balance_at: number
  next_balance_at: number
}

export type UpstreamScheduleUpdate = Omit<
  UpstreamSchedule,
  'last_balance_at' | 'next_balance_at'
>

export type UpstreamActionResult = {
  account_id: number
  channel_id?: number
  ok: boolean
  message: string
}

export type BindableChannel = {
  id: number
  name: string
  plugin: string
  realm?: string
  status?: number
  priority?: number
  group?: string
  bound_count?: number
  bound_account_ids?: number[]
  bound_accounts?: { id: number; label: string }[]
  bound_account_id?: number
  bound_account_label?: string
}

type Envelope<T> = { success?: boolean; message?: string; data?: T }

/** Plugins whose credentials live in the upstream account store, not in the channel. */
export const MANAGED_UPSTREAM_PLUGINS = ['workbuddy', 'trae', 'qoder'] as const

export function isManagedUpstreamPlugin(key: string | undefined | null): boolean {
  return Boolean(key) && MANAGED_UPSTREAM_PLUGINS.includes(key as (typeof MANAGED_UPSTREAM_PLUGINS)[number])
}

export async function listUpstreamAccounts() {
  const response = await api.get<
    Envelope<{ items: UpstreamAccount[]; schedule?: UpstreamSchedule }>
  >('/api/upstream-accounts')
  return response.data
}

export async function updateUpstreamSchedule(payload: UpstreamScheduleUpdate) {
  const response = await api.post<Envelope<{ schedule: UpstreamSchedule }>>(
    '/api/upstream-accounts/schedule',
    payload
  )
  return response.data
}

export async function listUpstreamAccountChannels(
  plugin: string,
  realm?: string
) {
  const response = await api.get<Envelope<{ items: BindableChannel[] }>>(
    '/api/upstream-accounts/channels',
    { params: realm ? { plugin, realm } : { plugin } }
  )
  return response.data
}

export async function checkInUpstreamAccounts(payload: {
  account_id?: number
  account_ids?: number[]
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/checkin',
    payload
  )
  return response.data
}

export async function refreshUpstreamBalances(payload: {
  account_id?: number
  account_ids?: number[]
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/balance',
    payload
  )
  return response.data
}

export async function bindUpstreamAccount(payload: {
  account_id?: number
  account_ids?: number[]
  channel_id?: number
  channel_ids?: number[]
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/bind',
    payload
  )
  return response.data
}

export async function setChannelUpstreamAccounts(payload: {
  channel_id: number
  account_ids: number[]
  multi_key_mode?: string
}) {
  const response = await api.post<
    Envelope<{ channel_id: number; account_ids: number[]; multi_key_mode?: string }>
  >('/api/upstream-accounts/channel-accounts', payload)
  return response.data
}

export async function unbindUpstreamAccount(payload: {
  account_id?: number
  account_ids?: number[]
  channel_id?: number
  channel_ids?: number[]
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/unbind',
    payload
  )
  return response.data
}

export async function deleteUpstreamAccount(payload: {
  account_id?: number
  account_ids?: number[]
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/delete',
    payload
  )
  return response.data
}

export async function updateUpstreamAccountStatus(payload: {
  account_id?: number
  account_ids?: number[]
  status: 'enabled' | 'disabled'
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/status',
    payload
  )
  return response.data
}

export async function clearUpstreamAccountCooldown(payload: {
  account_id?: number
  account_ids?: number[]
  model?: string
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/cooldown/clear',
    payload
  )
  return response.data
}

export async function updateUpstreamAccount(payload: {
  account_id?: number
  account_ids?: number[]
  label?: string
  proxy?: string
  base_url?: string
}) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/update',
    payload
  )
  return response.data
}

export async function exportUpstreamAccounts() {
  const response = await api.get('/api/upstream-accounts/export', {
    responseType: 'blob',
  })
  return response.data as Blob
}

export async function importUpstreamAccounts(document: unknown) {
  const response = await api.post<Envelope<{ items: UpstreamActionResult[] }>>(
    '/api/upstream-accounts/import',
    document
  )
  return response.data
}

export type UpstreamLoginStep = {
  type: string
  url?: string
  hint?: unknown
  user_code?: string
  verification_uri?: string
  interval?: number
  fields?: { name: string; label?: unknown; type?: string; required?: boolean }[]
  credential?: { account_id?: string; label?: string }
}

export async function startUpstreamAccountLogin(payload: {
  plugin: string
  base_url?: string
}) {
  const response = await api.post<
    Envelope<{ flow: string; step: UpstreamLoginStep }>
  >('/api/upstream-accounts/login/start', payload)
  return response.data
}

export async function continueUpstreamAccountLogin(payload: {
  flow: string
  input: Record<string, unknown>
}) {
  const response = await api.post<Envelope<{ step: UpstreamLoginStep }>>(
    '/api/upstream-accounts/login/continue',
    payload
  )
  return response.data
}
