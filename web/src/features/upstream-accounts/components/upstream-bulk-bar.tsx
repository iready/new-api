import {
  CalendarCheck,
  Coins,
  Globe,
  Link2,
  PlusSquare,
  Power,
  PowerOff,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import {
  bindUpstreamAccount,
  checkInUpstreamAccounts,
  clearUpstreamAccountCooldown,
  listUpstreamAccountChannels,
  refreshUpstreamBalances,
  updateUpstreamAccount,
  updateUpstreamAccountStatus,
  type BindableChannel,
  type UpstreamAccount,
} from '@/features/upstream-accounts/api'
import { cn } from '@/lib/utils'

type UpstreamBulkBarProps = {
  selectedAccounts: UpstreamAccount[]
  selectedChannelCount: number
  isBusy: (key: string) => boolean
  run: (key: string, action: () => Promise<unknown>) => Promise<void>
  onOpenBatchSync: () => void
  onOpenCreatePoolChannel: () => void
  onClearSelection: () => void
}

export function UpstreamBulkBar({
  selectedAccounts,
  selectedChannelCount,
  isBusy,
  run,
  onOpenBatchSync,
  onOpenCreatePoolChannel,
  onClearSelection,
}: UpstreamBulkBarProps) {
  const { t } = useTranslation()
  const [bindOpen, setBindOpen] = useState(false)
  const [bindLoading, setBindLoading] = useState(false)
  const [bindChannels, setBindChannels] = useState<BindableChannel[]>([])
  const [targetChannelIds, setTargetChannelIds] = useState<number[]>([])

  const [proxyOpen, setProxyOpen] = useState(false)
  const [proxyDraft, setProxyDraft] = useState('')

  const selectedIds = selectedAccounts.map((a) => a.id)
  const plugins = [...new Set(selectedAccounts.map((a) => a.plugin))]
  const samePlugin = plugins.length === 1
  const realms = [
    ...new Set(selectedAccounts.map((a) => a.realm).filter(Boolean) as string[]),
  ]
  const commonRealm = realms.length === 1 ? realms[0] : undefined

  const openBindDialog = async () => {
    if (!samePlugin) {
      toast.error(t('Select accounts from the same plugin to batch bind'))
      return
    }
    setBindOpen(true)
    setTargetChannelIds([])
    setBindLoading(true)
    try {
      const res = await listUpstreamAccountChannels(plugins[0], commonRealm)
      setBindChannels(res.data?.items ?? [])
    } catch {
      setBindChannels([])
    } finally {
      setBindLoading(false)
    }
  }

  const submitBind = async () => {
    if (targetChannelIds.length === 0) return
    await run('bulk-bind', () =>
      bindUpstreamAccount({
        account_ids: selectedIds,
        channel_ids: targetChannelIds,
      })
    )
    setBindOpen(false)
  }

  const submitProxy = async () => {
    await run('bulk-proxy', () =>
      updateUpstreamAccount({
        account_ids: selectedIds,
        proxy: proxyDraft.trim(),
      })
    )
    setProxyOpen(false)
    setProxyDraft('')
  }

  const toggleTargetChannel = (id: number) => {
    setTargetChannelIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  return (
    <>
      <div className='bg-muted/30 flex flex-wrap items-center gap-1.5 rounded-lg border px-3 py-2 text-xs'>
        <span className='mr-1 font-medium tabular-nums'>
          {t('{{accounts}} account(s), {{channels}} channel(s)', {
            accounts: selectedIds.length,
            channels: selectedChannelCount,
          })}
        </span>

        <Button
          size='xs'
          variant='default'
          disabled={!samePlugin}
          onClick={onOpenCreatePoolChannel}
        >
          <PlusSquare className='mr-1 size-3' />
          {t('Create pool / channels')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={!samePlugin || isBusy('bulk-bind')}
          onClick={() => void openBindDialog()}
        >
          <Link2 className='mr-1 size-3' />
          {t('Batch bind')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={selectedChannelCount === 0}
          onClick={onOpenBatchSync}
        >
          <SlidersHorizontal className='mr-1 size-3' />
          {t('Sync linked channels')}
        </Button>

        <div className='bg-border mx-0.5 hidden h-4 w-px sm:block' />

        <Button
          size='xs'
          variant='outline'
          disabled={isBusy('bulk-checkin')}
          onClick={() =>
            void run('bulk-checkin', () =>
              checkInUpstreamAccounts({ account_ids: selectedIds })
            )
          }
        >
          {isBusy('bulk-checkin') ? (
            <Spinner className='mr-1 size-3' />
          ) : (
            <CalendarCheck className='mr-1 size-3' />
          )}
          {t('Check in')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={isBusy('bulk-balance')}
          onClick={() =>
            void run('bulk-balance', () =>
              refreshUpstreamBalances({ account_ids: selectedIds })
            )
          }
        >
          {isBusy('bulk-balance') ? (
            <Spinner className='mr-1 size-3' />
          ) : (
            <Coins className='mr-1 size-3' />
          )}
          {t('Refresh balance')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={isBusy('bulk-enable')}
          onClick={() =>
            void run('bulk-enable', () =>
              updateUpstreamAccountStatus({
                account_ids: selectedIds,
                status: 'enabled',
              })
            )
          }
        >
          <Power className='mr-1 size-3' />
          {t('Enable')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={isBusy('bulk-disable')}
          onClick={() =>
            void run('bulk-disable', () =>
              updateUpstreamAccountStatus({
                account_ids: selectedIds,
                status: 'disabled',
              })
            )
          }
        >
          <PowerOff className='mr-1 size-3' />
          {t('Disable')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          disabled={isBusy('bulk-clear-cooldown')}
          onClick={() =>
            void run('bulk-clear-cooldown', () =>
              clearUpstreamAccountCooldown({ account_ids: selectedIds })
            )
          }
        >
          <RotateCcw className='mr-1 size-3' />
          {t('Clear cooldown')}
        </Button>

        <Button
          size='xs'
          variant='outline'
          onClick={() => {
            setProxyDraft('')
            setProxyOpen(true)
          }}
        >
          <Globe className='mr-1 size-3' />
          {t('Batch proxy')}
        </Button>

        <Button
          size='xs'
          variant='ghost'
          className='ml-auto'
          onClick={onClearSelection}
        >
          {t('Clear selection')}
        </Button>
      </div>

      {/* Batch Bind Dialog */}
      <Dialog open={bindOpen} onOpenChange={setBindOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('Batch bind to channels')}</DialogTitle>
            <DialogDescription>
              {t(
                'Append {{count}} selected account(s) to the checked channels without removing existing accounts in each pool.',
                { count: selectedIds.length }
              )}
            </DialogDescription>
          </DialogHeader>
          {bindLoading ? (
            <div className='text-muted-foreground flex items-center justify-center gap-2 py-6 text-xs'>
              <Spinner className='size-4' />
              {t('Loading...')}
            </div>
          ) : bindChannels.length === 0 ? (
            <div className='text-muted-foreground rounded-md border border-dashed py-6 text-center text-xs'>
              {t('No bindable channel for this plugin')}
            </div>
          ) : (
            <div className='max-h-64 space-y-1 overflow-y-auto'>
              {bindChannels.map((ch) => {
                const active = targetChannelIds.includes(ch.id)
                const count =
                  ch.bound_count ?? ch.bound_account_ids?.length ?? 0
                return (
                  <button
                    key={ch.id}
                    type='button'
                    onClick={() => toggleTargetChannel(ch.id)}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors',
                      active
                        ? 'border-primary bg-primary/5'
                        : 'hover:bg-muted/40 border-transparent'
                    )}
                  >
                    <span className='flex min-w-0 items-center gap-1.5 font-medium'>
                      <span className='truncate'>
                        #{ch.id} · {ch.name}
                      </span>
                      {ch.realm && (
                        <Badge variant='outline' className='h-4 shrink-0 px-1 text-[10px] uppercase'>
                          {ch.realm}
                        </Badge>
                      )}
                    </span>
                    <Badge variant='outline' className='h-5 shrink-0 px-1.5 text-[11px]'>
                      {t('{{count}} bound', { count })}
                    </Badge>
                  </button>
                )
              })}
            </div>
          )}
          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setBindOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              size='sm'
              disabled={targetChannelIds.length === 0 || isBusy('bulk-bind')}
              onClick={() => void submitBind()}
            >
              {isBusy('bulk-bind') && <Spinner className='mr-1 size-3.5' />}
              {t('Bind to {{count}} channel(s)', {
                count: targetChannelIds.length,
              })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch Proxy Dialog */}
      <Dialog open={proxyOpen} onOpenChange={setProxyOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('Batch set proxy')}</DialogTitle>
            <DialogDescription>
              {t(
                'Set the proxy address for {{count}} selected account(s). Leave empty to clear proxy.',
                { count: selectedIds.length }
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-1.5'>
            <Label className='text-xs'>{t('Proxy (optional)')}</Label>
            <Input
              value={proxyDraft}
              onChange={(e) => setProxyDraft(e.target.value)}
              placeholder='http://127.0.0.1:7890'
            />
          </div>
          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setProxyOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              size='sm'
              disabled={isBusy('bulk-proxy')}
              onClick={() => void submitProxy()}
            >
              {isBusy('bulk-proxy') && <Spinner className='mr-1 size-3.5' />}
              {t('Apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
