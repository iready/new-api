import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { JsonCodeEditor } from '@/components/json-code-editor'
import { MultiSelect } from '@/components/multi-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Switch } from '@/components/ui/switch'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  batchUpdateChannelFields,
  fetchUpstreamModels,
  getAllModels,
  getChannel,
  getChannels,
  getGroups,
} from '../../api'
import { channelsQueryKeys, parseModelsString } from '../../lib'
import { ModelMappingBatchDialog } from '../model-mapping-batch-dialog'
import { ModelMappingEditor } from '../model-mapping-editor'

export type ChannelBatchTarget = {
  id: number
  name: string
}

type ChannelBatchSyncDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  targets: ChannelBatchTarget[]
  onSuccess?: () => void
}

function parseMappingObject(raw: string): Record<string, string> {
  if (!raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

export function ChannelBatchSyncDialog({
  open,
  onOpenChange,
  targets,
  onSuccess,
}: ChannelBatchSyncDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [templateId, setTemplateId] = useState<number | null>(null)
  const [loadingTemplate, setLoadingTemplate] = useState(false)
  const [saving, setSaving] = useState(false)
  const [upstreamModels, setUpstreamModels] = useState<string[]>([])
  const [batchMappingOpen, setBatchMappingOpen] = useState(false)

  // Field enable toggles (only enabled sections overwrite targets)
  const [applyModels, setApplyModels] = useState(true)
  const [applyMapping, setApplyMapping] = useState(true)
  const [applyGroups, setApplyGroups] = useState(false)
  const [applyPriority, setApplyPriority] = useState(false)
  const [applyOverrides, setApplyOverrides] = useState(false)

  // Field values
  const [models, setModels] = useState<string[]>([])
  const [modelMapping, setModelMapping] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const [priority, setPriority] = useState('0')
  const [weight, setWeight] = useState('0')
  const [autoBan, setAutoBan] = useState(true)
  const [paramOverride, setParamOverride] = useState('')
  const [headerOverride, setHeaderOverride] = useState('')

  const groupsQuery = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: open,
  })

  const platformModelsQuery = useQuery({
    queryKey: ['all-models-batch-sync'],
    queryFn: async () =>
      ((await getAllModels()).data ?? [])
        .map((item) => item.id)
        .filter(Boolean),
    enabled: open,
    staleTime: 60_000,
  })

  const allChannelsQuery = useQuery({
    queryKey: ['channels-batch-templates'],
    queryFn: async () => {
      const res = await getChannels({ p: 1, page_size: 100 })
      const items = res.data?.items ?? []
      return items.map((item) => ({ id: item.id, name: item.name }))
    },
    enabled: open,
    staleTime: 15_000,
  })

  const loadTemplate = async (channelId: number) => {
    setTemplateId(channelId)
    setLoadingTemplate(true)
    setUpstreamModels([])
    try {
      const res = await getChannel(channelId)
      const ch = res.data
      if (ch) {
        setModels(parseModelsString(ch.models ?? ''))
        setModelMapping(ch.model_mapping ?? '')
        setGroups(
          (ch.group ?? '')
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
        )
        setPriority(String(ch.priority ?? 0))
        setWeight(String(ch.weight ?? 0))
        setAutoBan(ch.auto_ban !== 0)
        setParamOverride(ch.param_override ?? '')
        setHeaderOverride(ch.header_override ?? '')
      }
    } catch (error) {
      handleServerError(error, t('Failed to load the base channel'))
    } finally {
      setLoadingTemplate(false)
    }
    try {
      const upstream = await fetchUpstreamModels(channelId)
      if (upstream.success && Array.isArray(upstream.data)) {
        setUpstreamModels(upstream.data)
      }
    } catch {
      // Upstream discovery is optional for template loading.
    }
  }

  useEffect(() => {
    if (!open) return
    const ids = targets.map((item) => item.id)
    setSelectedIds(ids)
    setApplyModels(true)
    setApplyMapping(true)
    setApplyGroups(false)
    setApplyPriority(false)
    setApplyOverrides(false)
    if (ids.length > 0) {
      void loadTemplate(ids[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targets.map((item) => item.id).join(',')])

  const templateOptions = useMemo(() => {
    const map = new Map<number, string>()
    for (const item of targets) map.set(item.id, item.name || `#${item.id}`)
    for (const item of allChannelsQuery.data ?? []) {
      if (!map.has(item.id)) map.set(item.id, item.name || `#${item.id}`)
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }))
  }, [targets, allChannelsQuery.data])

  const groupOptions = useMemo(() => {
    const raw = groupsQuery.data?.data
    const fetched = Array.isArray(raw) ? raw : []
    const all = new Set([...fetched, ...groups])
    return [...all].map((value) => ({ label: value, value }))
  }, [groupsQuery.data, groups])

  const modelOptions = useMemo(() => {
    const fetched = Array.isArray(platformModelsQuery.data)
      ? platformModelsQuery.data
      : []
    const all = new Set([...fetched, ...upstreamModels, ...models])
    return [...all].map((value) => ({ label: value, value }))
  }, [platformModelsQuery.data, upstreamModels, models])

  const sourceModelOptions = useMemo(() => {
    const fetched = Array.isArray(platformModelsQuery.data)
      ? platformModelsQuery.data
      : []
    return [...new Set([...fetched, ...models])]
  }, [platformModelsQuery.data, models])

  const targetModelOptions = useMemo(() => {
    const fetched = Array.isArray(platformModelsQuery.data)
      ? platformModelsQuery.data
      : []
    return upstreamModels.length > 0
      ? upstreamModels
      : [...new Set([...models, ...fetched])]
  }, [upstreamModels, models, platformModelsQuery.data])

  const toggleTarget = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleSubmit = async () => {
    if (selectedIds.length === 0) {
      toast.error(t('Select at least one channel'))
      return
    }
    if (
      !applyModels &&
      !applyMapping &&
      !applyGroups &&
      !applyPriority &&
      !applyOverrides
    ) {
      toast.error(t('Select at least one field to sync'))
      return
    }

    const payload: Parameters<typeof batchUpdateChannelFields>[0] = {
      ids: selectedIds,
    }

    let nextModels = [...models]
    if (applyMapping) {
      const trimmed = modelMapping.trim()
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed)
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            toast.error(t('Model mapping must be valid JSON'))
            return
          }
          // Keep mapping source models present in models so routing hits immediately.
          if (applyModels) {
            const existing = new Set(nextModels)
            for (const key of Object.keys(parsed)) {
              if (key.trim()) existing.add(key.trim())
            }
            nextModels = [...existing]
          }
        } catch {
          toast.error(t('Model mapping must be valid JSON'))
          return
        }
      }
      payload.model_mapping = trimmed
    }

    if (applyModels) {
      if (nextModels.length === 0) {
        toast.error(t('Select at least one model'))
        return
      }
      payload.models = nextModels.join(',')
    }

    if (applyGroups) {
      if (groups.length === 0) {
        toast.error(t('Select at least one group'))
        return
      }
      payload.group = groups.join(',')
    }

    if (applyPriority) {
      const p = Number(priority)
      const w = Number(weight)
      if (!Number.isFinite(p) || !Number.isInteger(p)) {
        toast.error(t('Priority must be an integer'))
        return
      }
      if (!Number.isFinite(w) || !Number.isInteger(w) || w < 0) {
        toast.error(t('Weight must be a non-negative integer'))
        return
      }
      payload.priority = p
      payload.weight = w
      payload.auto_ban = autoBan ? 1 : 0
    }

    if (applyOverrides) {
      const po = paramOverride.trim()
      const ho = headerOverride.trim()
      if (po) {
        try {
          JSON.parse(po)
        } catch {
          toast.error(t('Parameter override must be valid JSON format'))
          return
        }
      }
      if (ho) {
        try {
          JSON.parse(ho)
        } catch {
          toast.error(t('Header override must be valid JSON format'))
          return
        }
      }
      payload.param_override = po
      payload.header_override = ho
    }

    setSaving(true)
    try {
      const res = await batchUpdateChannelFields(payload)
      if (!res.success) {
        handleServerError(res, t('The action failed'))
        return
      }
      toast.success(
        t('Synced configuration to {{count}} channel(s)', {
          count: res.data ?? selectedIds.length,
        })
      )
      await queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all })
      onSuccess?.()
      onOpenChange(false)
    } catch (error) {
      handleServerError(error, t('The action failed'))
    } finally {
      setSaving(false)
    }
  }

  const freeTargetIds = targets
    .filter((item) => item.name.toLowerCase().includes('free'))
    .map((item) => item.id)

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          <span className='flex items-center gap-2'>
            <SlidersHorizontal className='h-4 w-4' aria-hidden='true' />
            {t('Batch sync channel configuration')}
          </span>
        }
        description={t(
          'Only checked sections will overwrite the selected channels. Unchecked sections keep each channel unchanged.'
        )}
        contentClassName='max-w-3xl'
        contentHeight='auto'
        bodyClassName='space-y-4 max-h-[70vh] overflow-y-auto pr-1'
        footer={
          <>
            <Button
              variant='outline'
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              {t('Cancel')}
            </Button>
            <Button
              onClick={() => void handleSubmit()}
              disabled={saving || loadingTemplate || selectedIds.length === 0}
            >
              {saving && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
              {t('Apply to {{count}} channel(s)', { count: selectedIds.length })}
            </Button>
          </>
        }
      >
        {/* Target channel selection */}
        <div className='space-y-2 rounded-md border p-3'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <Label className='text-xs font-medium'>
              {t('Target channels')} ({selectedIds.length}/{targets.length})
            </Label>
            <div className='flex flex-wrap items-center gap-1.5'>
              <Button
                type='button'
                variant='ghost'
                size='xs'
                onClick={() => setSelectedIds(targets.map((item) => item.id))}
              >
                {t('Select all')}
              </Button>
              {freeTargetIds.length > 0 && freeTargetIds.length < targets.length && (
                <Button
                  type='button'
                  variant='ghost'
                  size='xs'
                  onClick={() => setSelectedIds(freeTargetIds)}
                >
                  {t('Only *free*')}
                </Button>
              )}
              <Button
                type='button'
                variant='ghost'
                size='xs'
                onClick={() => setSelectedIds([])}
              >
                {t('Clear')}
              </Button>
            </div>
          </div>
          <div className='flex flex-wrap gap-1.5'>
            {targets.map((item) => {
              const active = selectedIds.includes(item.id)
              return (
                <button
                  key={item.id}
                  type='button'
                  onClick={() => toggleTarget(item.id)}
                  className='cursor-pointer'
                >
                  <Badge variant={active ? 'default' : 'outline'}>
                    {item.name || `#${item.id}`}
                  </Badge>
                </button>
              )
            })}
          </div>
        </div>

        {/* Template selector */}
        <div className='flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5'>
          <div>
            <div className='text-xs font-medium'>{t('Load from template channel')}</div>
            <div className='text-muted-foreground text-[11px]'>
              {t('Copies its current settings into the form below for review.')}
            </div>
          </div>
          <div className='flex items-center gap-2'>
            {loadingTemplate && <Loader2 className='text-muted-foreground h-4 w-4 animate-spin' />}
            <Select
              value={templateId ? String(templateId) : ''}
              onValueChange={(value) => {
                const parsed = Number(value)
                if (parsed > 0) void loadTemplate(parsed)
              }}
            >
              <SelectTrigger size='sm' className='w-56'>
                <SelectValue placeholder={t('Choose template channel')} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {templateOptions.map((option) => (
                    <SelectItem key={option.id} value={String(option.id)}>
                      #{option.id} · {option.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Models */}
        <div className='space-y-2 rounded-md border p-3'>
          <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
            <Checkbox
              checked={applyModels}
              onCheckedChange={(val) => setApplyModels(Boolean(val))}
            />
            {t('Models')}
          </label>
          {applyModels && (
            <MultiSelect
              options={modelOptions}
              selected={models}
              onChange={setModels}
              placeholder={t('Select models or add custom ones')}
              allowCreate
              createLabel={t('Add custom model "{{value}}"')}
              maxVisibleChips={10}
              disabled={loadingTemplate}
            />
          )}
        </div>

        {/* Model Mapping */}
        <div className='space-y-2 rounded-md border p-3'>
          <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
            <Checkbox
              checked={applyMapping}
              onCheckedChange={(val) => setApplyMapping(Boolean(val))}
            />
            {t('Model Mapping')}
          </label>
          {applyMapping && (
            <ModelMappingEditor
              value={modelMapping}
              onChange={setModelMapping}
              disabled={loadingTemplate}
              sourceModelOptions={sourceModelOptions}
              targetModelOptions={targetModelOptions}
              upstreamModels={upstreamModels}
              onSwappedModels={(newSources) => {
                setModels((prev) => [...new Set([...prev, ...newSources])])
              }}
              onBatchAdd={() => setBatchMappingOpen(true)}
            />
          )}
        </div>

        {/* Groups */}
        <div className='space-y-2 rounded-md border p-3'>
          <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
            <Checkbox
              checked={applyGroups}
              onCheckedChange={(val) => setApplyGroups(Boolean(val))}
            />
            {t('Groups')}
          </label>
          {applyGroups && (
            <MultiSelect
              options={groupOptions}
              selected={groups}
              onChange={setGroups}
              placeholder={t('Select groups')}
              disabled={loadingTemplate}
            />
          )}
        </div>

        {/* Priority / Weight / AutoBan */}
        <div className='space-y-3 rounded-md border p-3'>
          <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
            <Checkbox
              checked={applyPriority}
              onCheckedChange={(val) => setApplyPriority(Boolean(val))}
            />
            {t('Priority, weight & auto-disable')}
          </label>
          {applyPriority && (
            <div className='grid gap-3 sm:grid-cols-3'>
              <div className='space-y-1'>
                <Label className='text-xs'>{t('Priority')}</Label>
                <Input
                  type='number'
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  disabled={loadingTemplate}
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>{t('Weight')}</Label>
                <Input
                  type='number'
                  min={0}
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  disabled={loadingTemplate}
                />
              </div>
              <div className='flex items-end pb-2'>
                <label className='flex cursor-pointer items-center gap-2 text-xs'>
                  <Switch
                    checked={autoBan}
                    onCheckedChange={(val) => setAutoBan(Boolean(val))}
                    disabled={loadingTemplate}
                  />
                  {t('Auto-disable on error')}
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Overrides */}
        <div className='space-y-3 rounded-md border p-3'>
          <label className='flex cursor-pointer items-center gap-2 text-sm font-medium'>
            <Checkbox
              checked={applyOverrides}
              onCheckedChange={(val) => setApplyOverrides(Boolean(val))}
            />
            {t('Parameter & header overrides')}
          </label>
          {applyOverrides && (
            <div className='space-y-3'>
              <div className='space-y-1'>
                <Label className='text-xs'>{t('Parameter Override')}</Label>
                <JsonCodeEditor
                  value={paramOverride}
                  onChange={setParamOverride}
                  disabled={loadingTemplate}
                  heightClassName='h-28 min-h-28 max-h-28'
                  placeholder='{"temperature": 1}'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>{t('Request Header Override')}</Label>
                <JsonCodeEditor
                  value={headerOverride}
                  onChange={setHeaderOverride}
                  disabled={loadingTemplate}
                  heightClassName='h-28 min-h-28 max-h-28'
                  placeholder='{}'
                />
              </div>
            </div>
          )}
        </div>
      </Dialog>

      {batchMappingOpen && (
        <ModelMappingBatchDialog
          open
          upstreamModels={upstreamModels}
          channelModels={models}
          initialSource={upstreamModels.length > 0 ? 'upstream' : 'channel'}
          onOpenChange={setBatchMappingOpen}
          onApply={(result) => {
            const merged = { ...parseMappingObject(modelMapping) }
            for (const pair of result.pairs) merged[pair.from] = pair.to
            setModelMapping(JSON.stringify(merged, null, 2))
            if (result.syncModels) {
              setModels((prev) => [
                ...new Set([...prev, ...result.pairs.map((p) => p.from)]),
              ])
            }
          }}
        />
      )}
    </>
  )
}
