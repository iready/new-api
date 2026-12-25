import { useQueryClient } from '@tanstack/react-query'
import { Layers, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { createChannel, getChannel } from '@/features/channels/api'
import { channelsQueryKeys } from '@/features/channels/lib'
import {
  listUpstreamAccountChannels,
  setChannelUpstreamAccounts,
  type BindableChannel,
  type UpstreamAccount,
} from '@/features/upstream-accounts/api'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

type UpstreamPoolChannelDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: UpstreamAccount[]
  onSuccess: () => Promise<void>
}

export function UpstreamPoolChannelDialog({
  open,
  onOpenChange,
  accounts,
  onSuccess,
}: UpstreamPoolChannelDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const plugin = accounts[0]?.plugin ?? ''
  const realms = [
    ...new Set(accounts.map((a) => a.realm).filter(Boolean) as string[]),
  ]
  const commonRealm = realms.length === 1 ? realms[0] : undefined

  const [mode, setMode] = useState<'pool' | 'individual'>('pool')
  const [nameInput, setNameInput] = useState('')
  const [templateId, setTemplateId] = useState<string>('none')
  const [templates, setTemplates] = useState<BindableChannel[]>([])
  const [priority, setPriority] = useState('100')
  const [loadingTemplates, setLoadingTemplates] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open || !plugin) return
    setMode('pool')
    setNameInput(`${plugin}-pool`)
    setTemplateId('none')
    setPriority('100')
    setLoadingTemplates(true)
    listUpstreamAccountChannels(plugin, commonRealm)
      .then((res) => {
        const items = res.data?.items ?? []
        setTemplates(items)
        if (items.length > 0) {
          setTemplateId(String(items[0].id))
          if (typeof items[0].priority === 'number') {
            setPriority(String(items[0].priority))
          }
        }
      })
      .catch(() => setTemplates([]))
      .finally(() => setLoadingTemplates(false))
  }, [open, plugin])

  const submit = async () => {
    if (!plugin || accounts.length === 0) return
    const trimmedName = nameInput.trim()
    if (!trimmedName) {
      toast.error(t('Please enter a channel name prefix'))
      return
    }
    const parsedPriority = Number(priority)
    if (!Number.isFinite(parsedPriority) || !Number.isInteger(parsedPriority)) {
      toast.error(t('Priority must be an integer'))
      return
    }

    setSubmitting(true)
    try {
      let baseModels = ''
      let baseMapping = ''
      let baseGroup = 'default'
      let baseParamOverride = ''
      let baseHeaderOverride = ''
      let baseStatusCodeMapping = ''
      let baseAutoBan = 1
      let baseWeight = 0
      let baseBaseUrl = ''

      if (templateId !== 'none') {
        const tplRes = await getChannel(Number(templateId))
        const tpl = tplRes.data
        if (tpl) {
          baseModels = tpl.models ?? ''
          baseMapping = tpl.model_mapping ?? ''
          baseGroup = tpl.group || 'default'
          baseParamOverride = tpl.param_override ?? ''
          baseHeaderOverride = tpl.header_override ?? ''
          baseStatusCodeMapping = tpl.status_code_mapping ?? ''
          baseAutoBan = tpl.auto_ban ?? 1
          baseWeight = tpl.weight ?? 0
          baseBaseUrl = tpl.base_url ?? ''
        }
      }

      const buildChannelPayload = (channelName: string) => ({
        mode: 'single' as const,
        channel: {
          name: channelName,
          type: 61,
          key: '',
          status: 1,
          base_url: baseBaseUrl,
          models: baseModels,
          model_mapping: baseMapping,
          group: baseGroup,
          priority: parsedPriority,
          weight: baseWeight,
          auto_ban: baseAutoBan,
          param_override: baseParamOverride,
          header_override: baseHeaderOverride,
          status_code_mapping: baseStatusCodeMapping,
          setting: JSON.stringify(
            commonRealm
              ? { task_plugin_key: plugin, plugin_config: { realm: commonRealm } }
              : { task_plugin_key: plugin }
          ),
        },
      })

      if (mode === 'pool') {
        const created = await createChannel(buildChannelPayload(trimmedName))
        if (!created.success) {
          handleServerError(created, t('Failed to create channel'))
          return
        }
        const newId =
          created.data?.ids?.[0] ??
          (created.data as { id?: number } | undefined)?.id
        if (newId && newId > 0) {
          await setChannelUpstreamAccounts({
            channel_id: newId,
            account_ids: accounts.map((a) => a.id),
            multi_key_mode: 'polling',
          })
          toast.success(
            t('Created pool channel {{name}} with {{count}} account(s)', {
              name: trimmedName,
              count: accounts.length,
            })
          )
        } else {
          toast.warning(
            t('Channel created, please bind accounts manually from the table.')
          )
        }
      } else {
        let okCount = 0
        for (const account of accounts) {
          const suffix =
            account.label?.trim() || account.account_id.slice(0, 8)
          const chName = `${trimmedName}-${suffix}`
          const created = await createChannel(buildChannelPayload(chName))
          if (!created.success) continue
          const newId =
            created.data?.ids?.[0] ??
            (created.data as { id?: number } | undefined)?.id
          if (newId && newId > 0) {
            await setChannelUpstreamAccounts({
              channel_id: newId,
              account_ids: [account.id],
              multi_key_mode: 'polling',
            })
            okCount++
          }
        }
        toast.success(
          t('Created and bound {{ok}}/{{total}} channel(s)', {
            ok: okCount,
            total: accounts.length,
          })
        )
      }

      await queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all })
      await onSuccess()
      onOpenChange(false)
    } catch (error) {
      handleServerError(error, t('Failed to create channel'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('Create pool or channels from template')}</DialogTitle>
          <DialogDescription>
            {t('Configure {{count}} selected {{plugin}} account(s) in one step.', {
              count: accounts.length,
              plugin,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-4'>
          <div className='grid gap-2 sm:grid-cols-2'>
            <button
              type='button'
              onClick={() => setMode('pool')}
              className={cn(
                'flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
                mode === 'pool'
                  ? 'border-primary bg-primary/5'
                  : 'hover:bg-muted/40'
              )}
            >
              <div className='flex items-center gap-1.5 text-sm font-medium'>
                <Users className='h-4 w-4' />
                {t('One pooled channel')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t('Share one configuration and rotate all selected accounts automatically.')}
              </p>
            </button>

            <button
              type='button'
              onClick={() => setMode('individual')}
              className={cn(
                'flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-left transition-colors',
                mode === 'individual'
                  ? 'border-primary bg-primary/5'
                  : 'hover:bg-muted/40'
              )}
            >
              <div className='flex items-center gap-1.5 text-sm font-medium'>
                <Layers className='h-4 w-4' />
                {t('One channel per account')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t('Clone the template settings into separate channels, one for each account.')}
              </p>
            </button>
          </div>

          <div className='space-y-1.5'>
            <Label className='text-xs'>
              {mode === 'pool'
                ? t('Channel name')
                : t('Channel name prefix')}
            </Label>
            <Input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder={mode === 'pool' ? `${plugin}-pool` : plugin}
            />
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Clone config from template')}</Label>
              <Select
                value={templateId}
                onValueChange={(value) => {
                  if (!value) return
                  setTemplateId(value)
                  const matched = templates.find(
                    (item) => String(item.id) === value
                  )
                  if (matched && typeof matched.priority === 'number') {
                    setPriority(String(matched.priority))
                  }
                }}
                disabled={loadingTemplates}
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem value='none'>{t('Blank channel')}</SelectItem>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={String(tpl.id)}>
                        #{tpl.id} · {tpl.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1.5'>
              <Label className='text-xs'>{t('Priority')}</Label>
              <Input
                type='number'
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant='outline'
            size='sm'
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            size='sm'
            disabled={submitting || !nameInput.trim()}
            onClick={() => void submit()}
          >
            {submitting && <Spinner className='mr-1 size-3.5' />}
            {mode === 'pool'
              ? t('Create & bind {{count}} account(s)', {
                  count: accounts.length,
                })
              : t('Create {{count}} channel(s)', {
                  count: accounts.length,
                })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
