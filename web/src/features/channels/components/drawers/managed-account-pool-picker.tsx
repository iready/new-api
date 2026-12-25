import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Users } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import {
  listUpstreamAccounts,
  type UpstreamAccount,
} from '@/features/upstream-accounts/api'
import { cn } from '@/lib/utils'

type ManagedAccountPoolPickerProps = {
  channelId: number | null
  pluginKey: string
  selectedIds: number[]
  onSelectedIdsChange: (ids: number[], isInitialSeed?: boolean) => void
  pollingMode: string
  onPollingModeChange: (mode: string) => void
  disabled?: boolean
}

function accountDisplayName(account: UpstreamAccount) {
  return account.label?.trim() || account.account_id
}

function balanceSummary(account: UpstreamAccount) {
  if (!account.balance_supported) return ''
  const remain =
    account.balance.limit > 0
      ? Math.max(0, account.balance.limit - account.balance.used)
      : account.balance.amount
  if (!Number.isFinite(remain) || remain <= 0) return ''
  return `${Math.round(remain * 100) / 100}`
}

export function ManagedAccountPoolPicker({
  channelId,
  pluginKey,
  selectedIds,
  onSelectedIdsChange,
  pollingMode,
  onPollingModeChange,
  disabled,
}: ManagedAccountPoolPickerProps) {
  const { t } = useTranslation()

  const query = useQuery({
    queryKey: ['upstream-accounts-pool', pluginKey],
    queryFn: async () => {
      const res = await listUpstreamAccounts()
      return res.data?.items ?? []
    },
    staleTime: 10_000,
  })

  const pluginAccounts = useMemo(
    () => (query.data ?? []).filter((item) => item.plugin === pluginKey),
    [query.data, pluginKey]
  )

  // Seed existing bindings once per channel edit open.
  useEffect(() => {
    if (!query.data || channelId === null) return
    const bound = pluginAccounts
      .filter((item) =>
        (item.bindings ?? []).some((b) => b.channel_id === channelId)
      )
      .sort((a, b) => {
        const sa =
          a.bindings.find((x) => x.channel_id === channelId)?.sort ?? 0
        const sb =
          b.bindings.find((x) => x.channel_id === channelId)?.sort ?? 0
        return sa - sb
      })
      .map((item) => item.id)
    onSelectedIdsChange(bound, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, pluginAccounts.length, Boolean(query.data)])

  const healthyIds = useMemo(
    () =>
      pluginAccounts
        .filter((a) => !a.needs_login && a.status !== 'disabled' && a.status !== 'auto_disabled')
        .map((a) => a.id),
    [pluginAccounts]
  )

  const toggle = (id: number, checked: boolean) => {
    if (disabled) return
    if (checked) {
      if (!selectedIds.includes(id)) onSelectedIdsChange([...selectedIds, id])
    } else {
      onSelectedIdsChange(selectedIds.filter((item) => item !== id))
    }
  }

  const effectiveMode = pollingMode === 'random' ? 'random' : 'polling'

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <Users className='text-muted-foreground h-4 w-4' aria-hidden='true' />
          <span className='text-sm font-medium'>
            {t('Bound account pool')}
          </span>
          <Badge variant='secondary' className='h-5 px-1.5 text-xs tabular-nums'>
            {t('{{count}} selected', { count: selectedIds.length })}
          </Badge>
        </div>
        <div className='flex items-center gap-1.5'>
          <Button
            type='button'
            variant='outline'
            size='xs'
            disabled={disabled || healthyIds.length === 0}
            onClick={() => onSelectedIdsChange(healthyIds)}
          >
            {t('Select healthy')}
          </Button>
          <Button
            type='button'
            variant='ghost'
            size='xs'
            disabled={disabled || selectedIds.length === 0}
            onClick={() => onSelectedIdsChange([])}
          >
            {t('Clear')}
          </Button>
        </div>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2'>
        <div className='space-y-0.5'>
          <div className='text-xs font-medium'>{t('Pool scheduling')}</div>
          <div className='text-muted-foreground text-[11px]'>
            {t(
              'Requests rotate across selected accounts and automatically skip cooling or failed ones.'
            )}
          </div>
        </div>
        <Select
          disabled={disabled}
          value={effectiveMode}
          onValueChange={(value) => {
            if (value) onPollingModeChange(value)
          }}
        >
          <SelectTrigger size='sm' className='w-36'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value='polling'>{t('Round-robin')}</SelectItem>
              <SelectItem value='random'>{t('Random')}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {query.isPending ? (
        <div className='text-muted-foreground flex items-center gap-2 py-4 text-xs'>
          <Spinner className='size-3.5' />
          {t('Loading...')}
        </div>
      ) : pluginAccounts.length === 0 ? (
        <div className='text-muted-foreground rounded-md border border-dashed p-3 text-xs'>
          {t(
            'No accounts for this plugin yet. Add accounts on the Upstream accounts page first.'
          )}
        </div>
      ) : (
        <div className='max-h-52 divide-y overflow-y-auto rounded-md border'>
          {pluginAccounts.map((account) => {
            const checked = selectedIds.includes(account.id)
            const remain = balanceSummary(account)
            const modelCooldownCount = Object.keys(
              account.model_cooldowns ?? {}
            ).length
            return (
              <label
                key={account.id}
                className={cn(
                  'hover:bg-muted/40 flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition-colors',
                  checked && 'bg-primary/5',
                  disabled && 'cursor-not-allowed opacity-60'
                )}
              >
                <div className='flex min-w-0 items-center gap-2.5'>
                  <Checkbox
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(val) => toggle(account.id, Boolean(val))}
                  />
                  <div className='min-w-0'>
                    <div className='flex items-center gap-1.5'>
                      <span className='truncate font-medium'>
                        {accountDisplayName(account)}
                      </span>
                      {account.realm && (
                        <Badge variant='outline' className='h-4 px-1 text-[10px] uppercase'>
                          {account.realm}
                        </Badge>
                      )}
                      {account.status === 'enabled' && !account.needs_login && (
                        <CheckCircle2
                          className='h-3 w-3 shrink-0 text-emerald-500'
                          aria-hidden='true'
                        />
                      )}
                    </div>
                    <div className='text-muted-foreground truncate font-mono text-[11px]'>
                      {account.account_id}
                    </div>
                  </div>
                </div>
                <div className='flex shrink-0 items-center gap-1.5'>
                  {remain && (
                    <Badge variant='outline' className='h-5 px-1.5 text-[11px] tabular-nums'>
                      {remain}
                    </Badge>
                  )}
                  {account.needs_login ? (
                    <Badge variant='destructive' className='h-5 px-1.5 text-[11px]'>
                      {t('Needs login')}
                    </Badge>
                  ) : account.status === 'cooling' ? (
                    <Badge variant='warning' className='h-5 px-1.5 text-[11px]'>
                      {t('Cooling')}
                    </Badge>
                  ) : account.status === 'disabled' ||
                    account.status === 'auto_disabled' ? (
                    <Badge variant='outline' className='h-5 px-1.5 text-[11px]'>
                      {t('Disabled')}
                    </Badge>
                  ) : modelCooldownCount > 0 ? (
                    <Badge variant='warning' className='h-5 px-1.5 text-[11px]'>
                      {t('{{count}} model cooling', {
                        count: modelCooldownCount,
                      })}
                    </Badge>
                  ) : null}
                </div>
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}
