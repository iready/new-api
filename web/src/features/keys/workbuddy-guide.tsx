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
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  MinusCircle,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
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
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  getApiKey,
  getSessionTokenKey,
  rememberSessionTokenKey,
  rotateApiKey,
} from './api'
import { API_KEY_STATUS } from './constants'

const route = getRouteApi('/_authenticated/keys/workbuddy')

function CopiedField(props: {
  step: number
  label: string
  hint?: string
  value: string
  copyLabel: string
}) {
  return (
    <div className='space-y-1.5'>
      <div className='flex items-center gap-2 text-sm font-medium'>
        <span className='bg-primary/10 text-primary inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums'>
          {props.step}
        </span>
        <span>{props.label}</span>
      </div>
      <div className='bg-muted/30 flex items-center gap-2 rounded-md border px-3 py-2'>
        <span className='min-w-0 flex-1 font-mono text-sm break-all'>
          {props.value}
        </span>
        <CopyButton value={props.value} aria-label={props.copyLabel} />
      </div>
      {props.hint && (
        <p className='text-muted-foreground text-xs'>{props.hint}</p>
      )}
    </div>
  )
}

function maskKey(key: string): string {
  if (key.length <= 12) return 'sk-••••••••'
  return `${key.slice(0, 7)}••••••••••••${key.slice(-4)}`
}

// Go 里没填服务器地址时默认就是 http://localhost:3000，和本机 3001、线上域名都不是一回事。
function chatCompletionsUrl(serverAddress: unknown): string {
  const fromStatus =
    typeof serverAddress === 'string'
      ? serverAddress.trim().replace(/\/+$/, '')
      : ''
  const pageOrigin = window.location.origin.replace(/\/+$/, '')
  const base =
    fromStatus && fromStatus !== 'http://localhost:3000'
      ? fromStatus
      : pageOrigin
  return `${base}/v1/chat/completions`
}

function limitedModels(enabled: boolean, raw: string | null | undefined) {
  if (!enabled) return []
  return (raw ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '')
}

export function WorkBuddyGuide() {
  const { t } = useTranslation()
  const { id } = route.useSearch()
  const { status } = useStatus()
  const endpoint = chatCompletionsUrl(status?.server_address)
  const [filter, setFilter] = useState('')
  const [modelName, setModelName] = useState('')
  const [plainKey, setPlainKey] = useState<string | null>(() =>
    id != null ? getSessionTokenKey(id) : null
  )
  const [showKey, setShowKey] = useState(false)
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false)
  const [rotating, setRotating] = useState(false)

  useEffect(() => {
    setPlainKey(id != null ? getSessionTokenKey(id) : null)
    setShowKey(false)
  }, [id])

  const keyQuery = useQuery({
    queryKey: ['workbuddy-key', id],
    enabled: id != null,
    queryFn: async () => {
      const info = requireServerSuccess(await getApiKey(id!))
      if (!info.data) {
        throw new Error('missing key')
      }
      return { key: info.data }
    },
  })

  const token = keyQuery.data?.key
  const group = token?.group?.trim() ?? ''
  const pinnedModels = limitedModels(
    Boolean(token?.model_limits_enabled),
    token?.model_limits
  )

  const modelsQuery = useQuery({
    queryKey: ['workbuddy-models', group],
    enabled: token != null && pinnedModels.length === 0,
    queryFn: async () => {
      const res = await api.get('/api/user/models', {
        params: group ? { group } : undefined,
      })
      const body = requireServerSuccess(res.data) as { data?: string[] }
      return Array.isArray(body.data) ? body.data : []
    },
  })

  const models = pinnedModels.length > 0 ? pinnedModels : (modelsQuery.data ?? [])
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return models
    return models.filter((name) => name.toLowerCase().includes(q))
  }, [filter, models])
  const modelsLoading = pinnedModels.length === 0 && modelsQuery.isLoading
  const modelsError = pinnedModels.length === 0 && modelsQuery.isError

  // Auto-select the first available model so users can copy right away.
  useEffect(() => {
    if (!modelName && models.length > 0) {
      setModelName(models[0])
    }
  }, [modelName, models])

  const handleRotate = async () => {
    if (id == null) return
    setRotating(true)
    try {
      const res = await rotateApiKey(id)
      const nextKey = res.data?.key
      if (!res.success || !nextKey) {
        handleServerError(res, t('Failed to rotate API key'))
        return
      }
      rememberSessionTokenKey(id, nextKey)
      setPlainKey(nextKey)
      setShowKey(true)
      setRotateConfirmOpen(false)
      toast.success(t('New API key generated. Copy it now before leaving.'))
    } catch (error) {
      handleServerError(error, t('Failed to rotate API key'))
    } finally {
      setRotating(false)
    }
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {token
          ? t('WorkBuddy setup for {{name}}', { name: token.name })
          : t('WorkBuddy setup')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button variant='outline' size='sm' render={<Link to='/keys' />}>
          {t('Back to API Keys')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {id == null ? (
          <p className='text-muted-foreground text-sm'>
            {t('Open a key menu and choose WorkBuddy setup.')}
          </p>
        ) : keyQuery.isLoading ? (
          <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
        ) : keyQuery.isError || !keyQuery.data ? (
          <p className='text-destructive text-sm'>
            {t('Refresh the list and try again.')}
          </p>
        ) : (
          <div className='mx-auto flex max-w-2xl flex-col gap-4'>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Open WorkBuddy settings → Models → Add model → Custom, then copy each value below.'
              )}
            </p>
            {token?.status !== API_KEY_STATUS.ENABLED && (
              <div className='border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm'>
                {t(
                  'This key is not enabled. Enable it before using it in WorkBuddy.'
                )}
              </div>
            )}

            <div className='space-y-5 rounded-lg border p-5'>
              {/* Step 1: API URL */}
              <CopiedField
                step={1}
                label={t('WorkBuddy API address')}
                value={endpoint}
                copyLabel={t('Copy API URL')}
              />

              {/* Step 2: API Key (copy cached or rotate in place) */}
              <div className='space-y-2 border-t pt-4'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-2 text-sm font-medium'>
                    <span className='bg-primary/10 text-primary inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums'>
                      2
                    </span>
                    <span>{t('WorkBuddy API Key label')}</span>
                  </div>
                  {plainKey && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='xs'
                      onClick={() => setRotateConfirmOpen(true)}
                    >
                      <RefreshCw className='mr-1 size-3' />
                      {t('Rotate key')}
                    </Button>
                  )}
                </div>

                {plainKey ? (
                  <div className='bg-muted/30 flex items-center gap-2 rounded-md border px-3 py-2'>
                    <span className='min-w-0 flex-1 font-mono text-sm break-all'>
                      {showKey ? plainKey : maskKey(plainKey)}
                    </span>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      aria-label={showKey ? t('Hide key') : t('Show key')}
                      onClick={() => setShowKey((prev) => !prev)}
                    >
                      {showKey ? (
                        <EyeOff className='size-4' />
                      ) : (
                        <Eye className='size-4' />
                      )}
                    </Button>
                    <CopyButton
                      value={plainKey}
                      aria-label={t('Copy API Key')}
                    />
                  </div>
                ) : (
                  <div className='bg-muted/20 flex flex-col gap-3 rounded-md border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between'>
                    <div className='text-muted-foreground space-y-0.5 text-xs'>
                      <p className='text-foreground flex items-center gap-1.5 font-medium'>
                        <KeyRound className='size-3.5' />
                        {t('Key is stored as a one-way digest')}
                      </p>
                      <p>
                        {t(
                          'Rotate to generate a new secret ready to copy here, while keeping this key’s name, group, quota, and model limits.'
                        )}
                      </p>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      className='shrink-0'
                      onClick={() => setRotateConfirmOpen(true)}
                    >
                      <RefreshCw className='mr-1.5 size-3.5' />
                      {t('Reset & get new key')}
                    </Button>
                  </div>
                )}
              </div>

              {/* Step 3: Model name (select pill -> copy from box) */}
              <div className='space-y-2 border-t pt-4'>
                <div className='flex items-center gap-2 text-sm font-medium'>
                  <span className='bg-primary/10 text-primary inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums'>
                    3
                  </span>
                  <span>{t('Model name')}</span>
                </div>
                <div className='bg-muted/30 flex items-center gap-2 rounded-md border px-3 py-2'>
                  <span className='min-w-0 flex-1 font-mono text-sm break-all'>
                    {modelName || (
                      <span className='text-muted-foreground font-sans'>
                        {t('Select a model below')}
                      </span>
                    )}
                  </span>
                  {modelName && (
                    <CopyButton
                      value={modelName}
                      aria-label={t('Copy model name')}
                    />
                  )}
                </div>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Click a model below to select it, then copy from the box above. auto is not a model name.'
                  )}
                </p>

                {models.length > 8 && (
                  <Input
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder={t('Filter models')}
                    aria-label={t('Filter models')}
                    className='h-8 text-xs'
                  />
                )}
                {modelsLoading ? (
                  <p className='text-muted-foreground text-sm'>
                    {t('Loading...')}
                  </p>
                ) : modelsError ? (
                  <p className='text-destructive text-sm'>
                    {t('Refresh the list and try again.')}
                  </p>
                ) : models.length === 0 ? (
                  <p className='text-sm'>
                    {t(
                      'You have no models yet. Ask an admin to enable a chat model, then come back.'
                    )}
                  </p>
                ) : shown.length === 0 ? (
                  <p className='text-muted-foreground text-sm'>
                    {t('No models match this filter.')}
                  </p>
                ) : (
                  <div className='flex flex-wrap gap-1.5'>
                    {shown.map((name) => {
                      const active = modelName === name
                      return (
                        <button
                          key={name}
                          type='button'
                          onClick={() => setModelName(name)}
                          className={cn(
                            'cursor-pointer rounded-md border px-2.5 py-1 font-mono text-xs transition-colors',
                            active
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'hover:bg-muted border-border bg-background'
                          )}
                        >
                          {name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Step 4: Clean static checklist (no fake interactive checkboxes/selects) */}
              <div className='space-y-3 border-t pt-4'>
                <div className='flex items-center gap-2 text-sm font-medium'>
                  <span className='bg-primary/10 text-primary inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums'>
                    4
                  </span>
                  <span>{t('Advanced settings checklist')}</span>
                </div>

                <div className='grid gap-3 sm:grid-cols-2'>
                  <div className='space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3'>
                    <div className='flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400'>
                      <CheckCircle2 className='size-3.5' />
                      {t('Turn ON')}
                    </div>
                    <ul className='space-y-1.5 text-xs'>
                      <li className='flex items-start justify-between gap-2'>
                        <span className='font-medium'>{t('Tool calling')}</span>
                        <Badge variant='secondary' className='h-5 text-[11px]'>
                          {t('Required')}
                        </Badge>
                      </li>
                      <li className='flex items-start justify-between gap-2'>
                        <span className='font-medium'>{t('Image input')}</span>
                        <Badge variant='outline' className='h-5 text-[11px]'>
                          {t('If supported')}
                        </Badge>
                      </li>
                    </ul>
                  </div>

                  <div className='bg-muted/20 space-y-2 rounded-md border p-3'>
                    <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-medium'>
                      <MinusCircle className='size-3.5' />
                      {t('Keep OFF / Default')}
                    </div>
                    <ul className='text-muted-foreground space-y-1 text-xs'>
                      <li>
                        <span className='text-foreground'>{t('Thinking mode')}</span>
                        {' · '}
                        {t('Off (unless model supports it)')}
                      </li>
                      <li>
                        <span className='text-foreground'>{t('Thinking only')}</span>
                        {' · '}
                        {t('Off')}
                      </li>
                      <li>
                        <span className='text-foreground'>{t('Custom protocol')}</span>
                        {' · '}
                        {t('Off')}
                      </li>
                      <li>
                        <span className='text-foreground'>
                          {t('Default thinking effort')}
                        </span>
                        {' · '}
                        {t('Auto')}
                      </li>
                      <li>
                        <span className='text-foreground'>
                          {t('Context length')}
                        </span>
                        {' · '}
                        {t('Provider default')}
                      </li>
                    </ul>
                  </div>
                </div>

                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Click Test connection beside the API Key. After it succeeds, click Save.'
                  )}
                </p>
              </div>
            </div>
          </div>
        )}
      </SectionPageLayout.Content>

      <AlertDialog open={rotateConfirmOpen} onOpenChange={setRotateConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Rotate this API key?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'A new sk-... secret will replace the old one immediately while keeping the name, group, quota, and model limits unchanged. Any client still using the old secret will stop working.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rotating}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={rotating}
              onClick={(event) => {
                event.preventDefault()
                void handleRotate()
              }}
            >
              {rotating && <Spinner className='mr-1.5 size-3.5' />}
              {t('Generate new key')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionPageLayout>
  )
}
