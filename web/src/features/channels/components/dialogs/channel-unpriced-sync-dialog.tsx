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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, RefreshCw, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import {
  buildPricingChanges,
  getModelPricing,
  invalidateModelPricing,
  saveModelPricing,
} from '@/features/model-pricing/api'
import {
  getSitePricingCurrency,
  isValidPricingCurrency,
} from '@/features/model-pricing/currency'
import { applyPriceSyncSelections } from '@/features/model-pricing/pricing'
import {
  fetchUpstreamRatios,
  getUpstreamChannels,
} from '@/features/system-settings/api'
import {
  DEFAULT_ENDPOINT,
  MODELS_DEV_PRESET_ENDPOINT,
  MODELS_DEV_PRESET_ID,
  OFFICIAL_CHANNEL_ENDPOINT,
  OFFICIAL_CHANNEL_ID,
  OPENROUTER_CHANNEL_TYPE,
  OPENROUTER_ENDPOINT,
} from '@/features/system-settings/models/constants'
import { PriceAdjustmentSelect } from '@/features/system-settings/models/price-adjustment-select'
import {
  adjustSyncPrice,
  type PriceAdjustment,
} from '@/features/system-settings/models/upstream-price-adjustment'
import {
  describeSyncPrice,
  getSyncExpressionPricing,
  getUpstreamDisplayName,
} from '@/features/system-settings/models/upstream-ratio-sync-helpers'
import type {
  PricingSyncValues,
  UpstreamChannel,
  UpstreamConfig,
} from '@/features/system-settings/types'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

type MatchType = 'exact' | 'case' | 'manual'

type ModelAssignment = {
  sourceId: number
  sourceLabel: string
  upstreamModel: string
  matchType: MatchType
  values: PricingSyncValues
  adjustment: PriceAdjustment
}

type FetchedSourceCatalog = {
  sourceId: number
  sourceLabel: string
  models: Record<string, PricingSyncValues>
  sortedNames: string[]
}

function getDefaultEndpointForChannel(channel: UpstreamChannel): string {
  if (channel.id === MODELS_DEV_PRESET_ID) return MODELS_DEV_PRESET_ENDPOINT
  if (channel.id === OFFICIAL_CHANNEL_ID) return OFFICIAL_CHANNEL_ENDPOINT
  if (channel.type === OPENROUTER_CHANNEL_TYPE) return OPENROUTER_ENDPOINT
  return DEFAULT_ENDPOINT
}

// Strict exact match first, then unique case-insensitive match. Variants with
// extra suffixes (e.g. -Official) are never guessed automatically.
function findStrictOrCaseMatch(
  target: string,
  catalog: FetchedSourceCatalog
): {
  upstreamModel: string
  matchType: 'exact' | 'case'
  values: PricingSyncValues
} | null {
  const exact = catalog.models[target]
  if (exact) {
    return { upstreamModel: target, matchType: 'exact', values: exact }
  }
  const lower = target.toLowerCase()
  const candidates = catalog.sortedNames.filter(
    (name) => name.toLowerCase() === lower
  )
  if (candidates.length === 1) {
    const matched = candidates[0]
    return {
      upstreamModel: matched,
      matchType: 'case',
      values: catalog.models[matched],
    }
  }
  return null
}

function matchBadgeLabel(
  matchType: MatchType,
  t: (key: string) => string
): string {
  if (matchType === 'exact') return t('Exact match')
  if (matchType === 'case') return t('Case-insensitive match')
  return t('Manual match')
}

export type ChannelUnpricedSyncDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  unpricedModels: string[]
  onSynced: () => Promise<void> | void
}

export function ChannelUnpricedSyncDialog({
  open,
  onOpenChange,
  unpricedModels,
  onSynced,
}: ChannelUnpricedSyncDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currencyConfig = useSystemConfigStore((state) => state.config.currency)
  const currency = useMemo(
    () => getSitePricingCurrency(currencyConfig),
    [currencyConfig]
  )
  const rate = isValidPricingCurrency(currency) ? currency.exchangeRate : null

  const [selectedSourceId, setSelectedSourceId] = useState<number>(
    OFFICIAL_CHANNEL_ID
  )
  const [catalogs, setCatalogs] = useState<
    Record<number, FetchedSourceCatalog>
  >({})
  const [assignments, setAssignments] = useState<
    Record<string, ModelAssignment>
  >({})
  const [checkedModels, setCheckedModels] = useState<string[]>([])
  const [pickerModel, setPickerModel] = useState<string | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const [autoFetchedOnOpen, setAutoFetchedOnOpen] = useState(false)

  const channelsQuery = useQuery({
    queryKey: ['upstream-channels'],
    queryFn: async () => requireServerSuccess(await getUpstreamChannels()),
    enabled: open,
  })
  const channels = useMemo(
    () => channelsQuery.data?.data ?? [],
    [channelsQuery.data?.data]
  )

  // Keep checkedModels & assignments aligned with current unpricedModels.
  useEffect(() => {
    if (!open) {
      setAutoFetchedOnOpen(false)
      setPickerModel(null)
      setPickerQuery('')
      return
    }
    const allowed = new Set(unpricedModels)
    setCheckedModels(unpricedModels)
    setAssignments((prev) => {
      const next: Record<string, ModelAssignment> = {}
      for (const [model, entry] of Object.entries(prev)) {
        if (allowed.has(model)) next[model] = entry
      }
      return next
    })
  }, [open, unpricedModels])

  // Ensure selectedSourceId points to an available source once channels load.
  useEffect(() => {
    if (!open || !channels.length) return
    const exists = channels.some((ch) => ch.id === selectedSourceId)
    if (!exists) {
      const official = channels.find((ch) => ch.id === OFFICIAL_CHANNEL_ID)
      setSelectedSourceId(official ? official.id : channels[0].id)
    }
  }, [open, channels, selectedSourceId])

  const activeCatalog = catalogs[selectedSourceId]

  const applyCatalogToModels = useCallback(
    (
      catalog: FetchedSourceCatalog,
      targetList: string[],
      overwriteExisting: boolean
    ) => {
      let matchedCount = 0
      setAssignments((prev) => {
        const next = { ...prev }
        for (const model of targetList) {
          if (!overwriteExisting && next[model]) continue
          const found = findStrictOrCaseMatch(model, catalog)
          if (!found) continue
          matchedCount += 1
          next[model] = {
            sourceId: catalog.sourceId,
            sourceLabel: catalog.sourceLabel,
            upstreamModel: found.upstreamModel,
            matchType: found.matchType,
            values: found.values,
            adjustment: prev[model]?.adjustment ?? 'keep',
          }
        }
        return next
      })
      return matchedCount
    },
    []
  )

  const fetchSourceMutation = useMutation({
    mutationFn: async (channel: UpstreamChannel) => {
      const upstream: UpstreamConfig = {
        id: channel.id,
        name: channel.name,
        base_url: channel.base_url,
        endpoint: getDefaultEndpointForChannel(channel),
      }
      const response = await fetchUpstreamRatios({
        upstreams: [upstream],
        timeout: 15,
        include_unchanged: true,
        target_models: unpricedModels,
      })
      if (!response.success || !response.data?.prices) {
        throw createServerError(response, t('Failed to fetch upstream prices'))
      }
      const failed = response.data.test_results.find(
        (item) => item.status === 'error'
      )
      if (failed) {
        throw new Error(
          `${getUpstreamDisplayName(failed.name, t)}: ${failed.error || t('Failed to fetch upstream prices')}`
        )
      }
      const models: Record<string, PricingSyncValues> = {}
      for (const [modelName, row] of Object.entries(response.data.prices)) {
        const firstSourceValues = Object.values(row.upstreams)[0]
        if (firstSourceValues) {
          models[modelName] = firstSourceValues
        }
      }
      const sortedNames = Object.keys(models).sort((a, b) => a.localeCompare(b))
      const catalog: FetchedSourceCatalog = {
        sourceId: channel.id,
        sourceLabel: getUpstreamDisplayName(channel.name, t),
        models,
        sortedNames,
      }
      return catalog
    },
    onSuccess: (catalog) => {
      setCatalogs((prev) => ({ ...prev, [catalog.sourceId]: catalog }))
      const filled = applyCatalogToModels(catalog, unpricedModels, false)
      if (filled > 0) {
        toast.success(
          t('Matched {{count}} model(s) from {{source}}', {
            count: filled,
            source: catalog.sourceLabel,
          })
        )
      }
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to fetch upstream prices'))
    },
  })

  // Auto-fetch the default preset once when the dialog opens.
  useEffect(() => {
    if (!open || autoFetchedOnOpen || !channels.length) return
    const target = channels.find((ch) => ch.id === selectedSourceId)
    if (!target) return
    setAutoFetchedOnOpen(true)
    const cached = catalogs[target.id]
    if (cached) {
      applyCatalogToModels(cached, unpricedModels, false)
      return
    }
    fetchSourceMutation.mutate(target)
  }, [
    open,
    autoFetchedOnOpen,
    channels,
    selectedSourceId,
    catalogs,
    unpricedModels,
    applyCatalogToModels,
    fetchSourceMutation,
  ])

  const handleSourceChange = (nextId: number) => {
    setSelectedSourceId(nextId)
    setPickerModel(null)
    const cached = catalogs[nextId]
    if (cached) {
      applyCatalogToModels(cached, unpricedModels, false)
      return
    }
    const target = channels.find((ch) => ch.id === nextId)
    if (target) {
      fetchSourceMutation.mutate(target)
    }
  }

  const handleRefetchActive = () => {
    const target = channels.find((ch) => ch.id === selectedSourceId)
    if (!target) return
    fetchSourceMutation.mutate(target)
  }

  const handleApplyActiveToChecked = () => {
    if (!activeCatalog || checkedModels.length === 0) return
    const matched = applyCatalogToModels(activeCatalog, checkedModels, true)
    if (matched === 0) {
      toast.warning(
        t('No exact or case-insensitive match found in {{source}}', {
          source: activeCatalog.sourceLabel,
        })
      )
      return
    }
    toast.success(
      t('Matched {{count}} model(s) from {{source}}', {
        count: matched,
        source: activeCatalog.sourceLabel,
      })
    )
  }

  const handleBatchAdjustment = (mode: PriceAdjustment) => {
    const scope =
      checkedModels.length > 0 ? checkedModels : Object.keys(assignments)
    setAssignments((prev) => {
      const next = { ...prev }
      for (const model of scope) {
        if (next[model]) {
          next[model] = { ...next[model], adjustment: mode }
        }
      }
      return next
    })
  }

  const handleClearChecked = () => {
    setAssignments((prev) => {
      const next = { ...prev }
      for (const model of checkedModels) {
        delete next[model]
      }
      return next
    })
  }

  const handlePickReferenceModel = (
    targetModel: string,
    upstreamModel: string
  ) => {
    if (!activeCatalog) return
    const values = activeCatalog.models[upstreamModel]
    if (!values) return
    setAssignments((prev) => ({
      ...prev,
      [targetModel]: {
        sourceId: activeCatalog.sourceId,
        sourceLabel: activeCatalog.sourceLabel,
        upstreamModel,
        matchType: 'manual',
        values,
        adjustment: prev[targetModel]?.adjustment ?? 'keep',
      },
    }))
    setPickerModel(null)
    setPickerQuery('')
  }

  const adjustedByModel = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(assignments).map(([model, entry]) => [
          model,
          adjustSyncPrice(entry.values, entry.adjustment, rate),
        ])
      ),
    [assignments, rate]
  )

  const hasAdjustmentErrors = Object.values(adjustedByModel).some(
    (result) => Boolean(result.error)
  )

  const assignedModels = Object.keys(assignments)

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (assignedModels.length === 0) return 0
      const resolutions: Record<string, PricingSyncValues> = {}
      for (const model of assignedModels) {
        const adjusted = adjustedByModel[model]?.values
        if (!adjusted) {
          throw new Error(t('Invalid price adjustment'))
        }
        // Write under the channel's exact model name so clients can see it.
        resolutions[model] = adjusted
      }
      const baseline = await getModelPricing(assignedModels)
      const after = applyPriceSyncSelections(baseline.options, resolutions)
      const changes = buildPricingChanges(baseline, baseline.options, after)
      await saveModelPricing(changes)
      return assignedModels.length
    },
    onSuccess: async (savedCount) => {
      if (!savedCount) return
      toast.success(
        t('Saved pricing for {{count}} model(s)', { count: savedCount })
      )
      await invalidateModelPricing(queryClient)
      await onSynced()
      const remaining = unpricedModels.filter((m) => !assignments[m])
      setAssignments({})
      if (remaining.length === 0) {
        onOpenChange(false)
      }
    },
    onError: (error: Error) => {
      handleServerError(error, t('Failed to sync prices'))
    },
  })

  const filteredPickerCandidates = useMemo(() => {
    if (!activeCatalog) return []
    const q = pickerQuery.trim().toLowerCase()
    const matches = q
      ? activeCatalog.sortedNames.filter((name) =>
          name.toLowerCase().includes(q)
        )
      : activeCatalog.sortedNames
    return matches.slice(0, 60)
  }, [activeCatalog, pickerQuery])

  const allChecked =
    unpricedModels.length > 0 && checkedModels.length === unpricedModels.length
  const someChecked =
    checkedModels.length > 0 && checkedModels.length < unpricedModels.length

  const toggleAll = (checked: boolean) => {
    setCheckedModels(checked ? [...unpricedModels] : [])
  }

  const toggleOne = (model: string, checked: boolean) => {
    setCheckedModels((prev) => {
      if (checked) {
        return prev.includes(model) ? prev : [...prev, model]
      }
      return prev.filter((item) => item !== model)
    })
  }

  const activeMatchedCount = useMemo(() => {
    if (!activeCatalog) return 0
    return unpricedModels.filter((model) =>
      Boolean(findStrictOrCaseMatch(model, activeCatalog))
    ).length
  }, [activeCatalog, unpricedModels])

  const busy = fetchSourceMutation.isPending || saveMutation.isPending

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='flex max-h-[85dvh] flex-col gap-3 sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>{t('Batch set pricing for unpriced models')}</DialogTitle>
          <DialogDescription>
            {t(
              'Pick a price source to auto-match exact or case-insensitive names. For other variants, pick a reference model manually or switch to another source. Saving writes under the channel model name.'
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Source selector bar */}
        <div className='bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg border p-2.5'>
          <span className='text-muted-foreground text-xs font-medium'>
            {t('Price source')}
          </span>
          <select
            className='border-input bg-background h-8 min-w-52 flex-1 rounded-md border px-2 text-xs'
            value={selectedSourceId}
            disabled={channelsQuery.isLoading || busy}
            onChange={(event) => handleSourceChange(Number(event.target.value))}
          >
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {getUpstreamDisplayName(channel.name, t)}
                {channel.id > 0 ? ` (#${channel.id})` : ''}
              </option>
            ))}
          </select>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={busy || !channels.length}
            onClick={handleRefetchActive}
          >
            {fetchSourceMutation.isPending ? (
              <Spinner className='size-3.5' />
            ) : (
              <RefreshCw className='size-3.5' />
            )}
            {t('Fetch prices')}
          </Button>
          {activeCatalog && (
            <span className='text-muted-foreground w-full text-xs'>
              {t(
                '{{source}}: {{total}} models loaded, {{matched}} matched automatically',
                {
                  source: activeCatalog.sourceLabel,
                  total: activeCatalog.sortedNames.length,
                  matched: activeMatchedCount,
                }
              )}
            </span>
          )}
        </div>

        {/* Batch toolbar */}
        <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
          <div className='flex flex-wrap items-center gap-2'>
            <label className='inline-flex cursor-pointer items-center gap-1.5'>
              <Checkbox
                checked={allChecked}
                indeterminate={someChecked}
                onCheckedChange={(value) => toggleAll(Boolean(value))}
              />
              <span>
                {t('Selected {{selected}} / {{total}}', {
                  selected: checkedModels.length,
                  total: unpricedModels.length,
                })}
              </span>
            </label>
            <Button
              type='button'
              variant='outline'
              size='xs'
              disabled={busy || !activeCatalog || checkedModels.length === 0}
              onClick={handleApplyActiveToChecked}
            >
              {t('Apply source to selected')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='xs'
              disabled={
                busy ||
                checkedModels.length === 0 ||
                !checkedModels.some((m) => Boolean(assignments[m]))
              }
              onClick={handleClearChecked}
            >
              {t('Clear selected')}
            </Button>
          </div>

          <PriceAdjustmentSelect
            value={null}
            currency={currency}
            label={t('Set selected prices')}
            disabled={busy || assignedModels.length === 0}
            onChange={handleBatchAdjustment}
          />
        </div>

        {/* Unpriced models table */}
        <div className='min-h-0 flex-1 overflow-y-auto rounded-lg border'>
          <table className='w-full text-xs'>
            <thead className='bg-muted/40 sticky top-0 z-10 border-b text-left'>
              <tr>
                <th className='w-9 px-2.5 py-2'>
                  <span className='sr-only'>{t('Select')}</span>
                </th>
                <th className='px-2.5 py-2 font-medium'>
                  {t('Channel model')}
                </th>
                <th className='px-2.5 py-2 font-medium'>
                  {t('Selected pricing')}
                </th>
                <th className='w-40 px-2.5 py-2 text-right font-medium'>
                  {t('Reference model')}
                </th>
              </tr>
            </thead>
            <tbody>
              {unpricedModels.map((model) => {
                const assigned = assignments[model]
                const adjusted = assigned ? adjustedByModel[model] : undefined
                const isChecked = checkedModels.includes(model)
                const priceText = adjusted?.values
                  ? describeSyncPrice(adjusted.values, t)
                  : ''
                const sitePriceText =
                  adjusted?.values &&
                  isValidPricingCurrency(currency) &&
                  (adjusted.values.billing_mode !== 'tiered_expr' ||
                    getSyncExpressionPricing(
                      String(adjusted.values.billing_expr),
                      t
                    ))
                    ? describeSyncPrice(adjusted.values, t, currency)
                    : ''

                return (
                  <tr
                    key={model}
                    className='hover:bg-muted/20 border-b align-top last:border-0'
                  >
                    <td className='px-2.5 py-2.5'>
                      <Checkbox
                        checked={isChecked}
                        onCheckedChange={(value) =>
                          toggleOne(model, Boolean(value))
                        }
                      />
                    </td>
                    <td className='px-2.5 py-2.5'>
                      <div className='font-mono text-xs font-medium break-all'>
                        {model}
                      </div>
                    </td>
                    <td className='px-2.5 py-2.5'>
                      {assigned ? (
                        <div className='space-y-1'>
                          <div className='flex flex-wrap items-center gap-1'>
                            <Badge variant='secondary' className='h-4.5 px-1.5 text-[11px]'>
                              {assigned.sourceLabel}
                            </Badge>
                            <Badge variant='outline' className='h-4.5 px-1.5 text-[11px]'>
                              {matchBadgeLabel(assigned.matchType, t)}
                            </Badge>
                            {assigned.upstreamModel !== model && (
                              <span className='text-muted-foreground font-mono text-[11px]'>
                                ← {assigned.upstreamModel}
                              </span>
                            )}
                            <button
                              type='button'
                              aria-label={t('Clear')}
                              className='text-muted-foreground hover:text-foreground ml-auto inline-flex size-4 items-center justify-center rounded-full'
                              onClick={() =>
                                setAssignments((prev) => {
                                  const next = { ...prev }
                                  delete next[model]
                                  return next
                                })
                              }
                            >
                              <X className='size-3' />
                            </button>
                          </div>
                          {adjusted?.error ? (
                            <div className='text-destructive text-[11px]'>
                              {adjusted.error}
                            </div>
                          ) : (
                            <div className='text-muted-foreground text-[11px] break-all'>
                              <span className='text-foreground'>{priceText}</span>
                              {sitePriceText && sitePriceText !== priceText && (
                                <span className='ml-1.5 opacity-80'>
                                  ({sitePriceText})
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className='text-muted-foreground'>
                          {t('Unmatched — pick a reference model or switch source')}
                        </span>
                      )}
                    </td>
                    <td className='px-2.5 py-2.5 text-right'>
                      <div className='inline-flex items-center justify-end gap-1'>
                        {assigned && (
                          <PriceAdjustmentSelect
                            compact
                            value={assigned.adjustment}
                            currency={currency}
                            label={t('Adjust price')}
                            disabled={busy}
                            onChange={(mode) =>
                              setAssignments((prev) => {
                                const current = prev[model]
                                if (!current) return prev
                                return {
                                  ...prev,
                                  [model]: { ...current, adjustment: mode },
                                }
                              })
                            }
                          />
                        )}
                        <Popover
                          open={pickerModel === model}
                          onOpenChange={(isOpen) => {
                            if (isOpen) {
                              setPickerModel(model)
                              setPickerQuery('')
                            } else if (pickerModel === model) {
                              setPickerModel(null)
                            }
                          }}
                        >
                          <PopoverTrigger
                            render={
                              <Button
                                type='button'
                                variant='outline'
                                size='xs'
                                disabled={!activeCatalog || busy}
                              />
                            }
                          >
                            <Search className='size-3' />
                            {t('Pick model')}
                          </PopoverTrigger>
                          <PopoverContent align='end' className='w-80 p-2'>
                            <div className='relative mb-2'>
                              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
                              <Input
                                value={pickerQuery}
                                onChange={(event) =>
                                  setPickerQuery(event.target.value)
                                }
                                placeholder={t(
                                  'Search in {{source}}...',
                                  {
                                    source:
                                      activeCatalog?.sourceLabel ||
                                      t('Price source'),
                                  }
                                )}
                                className='h-7 pl-7 text-xs'
                                autoFocus
                              />
                            </div>
                            <div className='max-h-60 space-y-0.5 overflow-y-auto'>
                              {filteredPickerCandidates.length === 0 ? (
                                <div className='text-muted-foreground py-4 text-center text-xs'>
                                  {t('No results found')}
                                </div>
                              ) : (
                                filteredPickerCandidates.map((candidate) => {
                                  const values = activeCatalog?.models[candidate]
                                  const isSelected =
                                    assigned?.sourceId ===
                                      activeCatalog?.sourceId &&
                                    assigned?.upstreamModel === candidate
                                  return (
                                    <button
                                      key={candidate}
                                      type='button'
                                      onClick={() =>
                                        handlePickReferenceModel(
                                          model,
                                          candidate
                                        )
                                      }
                                      className={cn(
                                        'hover:bg-accent hover:text-accent-foreground flex w-full flex-col rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                                        isSelected && 'bg-accent/60'
                                      )}
                                    >
                                      <div className='flex items-center justify-between gap-2'>
                                        <span className='truncate font-mono font-medium'>
                                          {candidate}
                                        </span>
                                        {isSelected && (
                                          <Check className='size-3.5 shrink-0' />
                                        )}
                                      </div>
                                      {values && (
                                        <span className='text-muted-foreground truncate text-[11px]'>
                                          {describeSyncPrice(values, t)}
                                        </span>
                                      )}
                                    </button>
                                  )
                                })
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <DialogFooter className='sm:items-center sm:justify-between'>
          <span className='text-muted-foreground text-xs'>
            {t('Ready: {{ready}} / {{total}} model(s)', {
              ready: assignedModels.length,
              total: unpricedModels.length,
            })}
            {isValidPricingCurrency(currency)
              ? ` · 1 USD = ${String(rate)} ${currency.label}`
              : ''}
          </span>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={saveMutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              disabled={
                saveMutation.isPending ||
                assignedModels.length === 0 ||
                hasAdjustmentErrors
              }
              onClick={() => saveMutation.mutate()}
            >
              {saveMutation.isPending && <Spinner className='size-3.5' />}
              {t('Save {{count}} model pricing', {
                count: assignedModels.length,
              })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
