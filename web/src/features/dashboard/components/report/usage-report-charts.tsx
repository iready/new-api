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
import { VChart } from '@visactor/react-vchart'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Cpu,
  Gauge,
  Hash,
  KeyRound,
  Layers,
  Network,
  WalletCards,
} from 'lucide-react'
import { type ComponentType, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useThemeCustomization } from '@/context/theme-customization-provider'
import { useTheme } from '@/context/theme-provider'
import { getUsageReport } from '@/features/dashboard/api'
import { getDefaultDays } from '@/features/dashboard/lib'
import { getDashboardChartColors } from '@/features/dashboard/lib/charts'
import type {
  DashboardFilters,
  UsageReport,
  UsageReportItem,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatBillingCurrencyFromUSD, getCurrencyDisplay } from '@/lib/currency'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import { computeTimeRange } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'
import { useAuthStore } from '@/stores/auth-store'

type ReportMetric = 'cost' | 'tokens' | 'requests'

type StatTone =
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'chart-4'
  | 'chart-5'

const METRIC_OPTIONS: { value: ReportMetric; labelKey: string }[] = [
  { value: 'cost', labelKey: 'Cost' },
  { value: 'tokens', labelKey: 'Tokens' },
  { value: 'requests', labelKey: 'Requests' },
]

let themeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

interface UsageReportChartsProps {
  filters: DashboardFilters
}

function getCacheHitRate(item: UsageReportItem): number {
  if (item.prompt_tokens <= 0) return 0
  return Math.min(100, (item.cache_tokens / item.prompt_tokens) * 100)
}

function formatMoneyFromQuota(
  quota: number,
  quotaPerUnit: number,
  locale: Intl.LocalesArgument
): string {
  const unit = quotaPerUnit > 0 ? quotaPerUnit : 500000
  const usd = quota / unit
  return formatBillingCurrencyFromUSD(usd, {
    digitsLarge: 2,
    digitsSmall: 4,
    abbreviate: false,
    minimumNonZero: usd > 0 ? 0.0001 : 0,
    locale,
  })
}

function getMetricValue(
  item: UsageReportItem,
  metric: ReportMetric,
  quotaPerUnit: number
): number {
  if (metric === 'cost') {
    const unit = quotaPerUnit > 0 ? quotaPerUnit : 500000
    return item.quota / unit
  }
  if (metric === 'tokens') return item.total_tokens
  return item.requests
}

function buildBarSpec(
  items: UsageReportItem[],
  metric: ReportMetric,
  quotaPerUnit: number,
  barRadius: number,
  color: string,
  locale: Intl.LocalesArgument,
  formatCost: (quota: number) => string,
  labels: { cost: string; tokens: string; requests: string; cacheHit: string }
) {
  const sorted = [...items]
    .sort(
      (a, b) =>
        getMetricValue(b, metric, quotaPerUnit) -
        getMetricValue(a, metric, quotaPerUnit)
    )
    .slice(0, 12)
    .reverse()

  const values = sorted.map((item) => ({
    name: item.label,
    value: getMetricValue(item, metric, quotaPerUnit),
    quota: item.quota,
    requests: item.requests,
    total_tokens: item.total_tokens,
    cache_rate: getCacheHitRate(item),
  }))

  return {
    type: 'bar',
    direction: 'horizontal',
    data: [{ values }],
    xField: 'value',
    yField: 'name',
    padding: { top: 8, right: 24, bottom: 24, left: 8 },
    bar: {
      style: {
        fill: color,
        cornerRadius: [0, barRadius, barRadius, 0],
      },
    },
    axes: [
      {
        orient: 'bottom',
        grid: { visible: true },
        label: {
          formatMethod: (val: unknown) => {
            const num = Number(val)
            if (!Number.isFinite(num)) return String(val ?? '')
            if (metric === 'cost') {
              return formatBillingCurrencyFromUSD(num, {
                digitsLarge: 2,
                digitsSmall: 4,
                abbreviate: true,
                locale,
              })
            }
            return formatCompactNumber(num, locale)
          },
        },
      },
      {
        orient: 'left',
        label: {
          autoLimit: true,
          style: { maxLineWidth: 160 },
        },
      },
    ],
    tooltip: {
      mark: {
        title: {
          value: (datum: Record<string, unknown>) => String(datum.name ?? ''),
        },
        content: [
          {
            key: labels.cost,
            value: (datum: Record<string, unknown>) =>
              formatCost(Number(datum.quota ?? 0)),
          },
          {
            key: labels.tokens,
            value: (datum: Record<string, unknown>) =>
              formatNumber(Number(datum.total_tokens ?? 0), locale),
          },
          {
            key: labels.requests,
            value: (datum: Record<string, unknown>) =>
              formatNumber(Number(datum.requests ?? 0), locale),
          },
          {
            key: labels.cacheHit,
            value: (datum: Record<string, unknown>) =>
              `${Number(datum.cache_rate ?? 0).toFixed(1)}%`,
          },
        ],
      },
    },
  }
}

interface ReportSectionProps {
  title: string
  totalLabel: string
  icon: ComponentType
  iconTone: StatTone
  items: UsageReportItem[]
  metric: ReportMetric
  onMetricChange: (metric: ReportMetric) => void
  loading: boolean
  themeReady: boolean
  color: string
  barRadius: number
  quotaPerUnit: number
  locale: Intl.LocalesArgument
  nameHeader: string
  showIdPrefix?: boolean
  resolvedTheme: string
  presetKey: string
}

function ReportSection(props: ReportSectionProps) {
  const { t } = useTranslation()
  const Icon = props.icon
  const formatCost = (quota: number) =>
    formatMoneyFromQuota(quota, props.quotaPerUnit, props.locale)

  const spec = useMemo(
    () =>
      buildBarSpec(
        props.items,
        props.metric,
        props.quotaPerUnit,
        props.barRadius,
        props.color,
        props.locale,
        formatCost,
        {
          cost: t('Cost'),
          tokens: t('Tokens'),
          requests: t('Requests'),
          cacheHit: t('Cache Hit Rate'),
        }
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      props.items,
      props.metric,
      props.quotaPerUnit,
      props.barRadius,
      props.color,
      props.locale,
      t,
    ]
  )

  const chartHeight = Math.max(180, Math.min(340, props.items.length * 32 + 48))

  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex w-full flex-col gap-1.5 border-b px-3 py-2 sm:gap-3 sm:px-5 sm:py-3 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex min-w-0 items-center gap-2'>
          <IconBadge tone={props.iconTone} size='sm'>
            <Icon />
          </IconBadge>
          <div className='truncate text-sm font-semibold'>{props.title}</div>
          <span className='text-muted-foreground shrink-0 text-xs'>
            {t('Total:')} {props.totalLabel}
          </span>
        </div>

        <div className='bg-muted/60 inline-flex h-7 w-full overflow-x-auto rounded-lg border p-0.5 sm:h-8 sm:w-auto'>
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type='button'
              onClick={() => props.onMetricChange(opt.value)}
              className={cn(
                'shrink-0 rounded-md px-3 text-xs font-medium transition-colors',
                props.metric === opt.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {props.loading && (
        <div className='p-3 sm:p-5'>
          <Skeleton className='h-56 w-full' />
        </div>
      )}

      {!props.loading && props.items.length === 0 && (
        <div className='text-muted-foreground flex h-44 items-center justify-center px-4 text-sm'>
          {t('No data available')}
        </div>
      )}

      {!props.loading && props.items.length > 0 && (
        <>
          <div className='p-1.5 sm:p-2'>
            {props.themeReady && (
              <div style={{ height: chartHeight }} className='w-full'>
                <VChart
                  key={`${props.title}-${props.metric}-${props.items.length}-${props.resolvedTheme}-${props.presetKey}`}
                  spec={{
                    ...spec,
                    theme: props.resolvedTheme === 'dark' ? 'dark' : 'light',
                    background: 'transparent',
                  }}
                  option={VCHART_OPTION}
                />
              </div>
            )}
          </div>
          <div className='overflow-x-auto border-t'>
            <Table>
              <TableHeader>
                <TableRow className='hover:bg-transparent'>
                  <TableHead className='pl-4 sm:pl-5'>
                    {props.nameHeader}
                  </TableHead>
                  <TableHead className='text-right'>{t('Requests')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Prompt Tokens')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Cache Tokens')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Completion Tokens')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Total Tokens')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Cache Hit Rate')}
                  </TableHead>
                  <TableHead className='pr-4 text-right sm:pr-5'>
                    {t('Cost')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {props.items.map((item) => {
                  const hitRate = getCacheHitRate(item)
                  const label =
                    props.showIdPrefix &&
                    item.id &&
                    !item.label.startsWith('#')
                      ? `#${item.id} ${item.label}`
                      : item.label
                  return (
                    <TableRow key={item.key}>
                      <TableCell className='max-w-[220px] truncate pl-4 font-medium sm:pl-5'>
                        {label}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {formatNumber(item.requests, props.locale)}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {formatNumber(item.prompt_tokens, props.locale)}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {formatNumber(item.cache_tokens, props.locale)}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {formatNumber(item.completion_tokens, props.locale)}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {formatNumber(item.total_tokens, props.locale)}
                      </TableCell>
                      <TableCell className='text-right font-mono tabular-nums'>
                        {`${hitRate.toFixed(1)}%`}
                      </TableCell>
                      <TableCell className='pr-4 text-right font-mono font-medium tabular-nums sm:pr-5'>
                        {formatCost(item.quota)}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  )
}

export function UsageReportCharts(props: UsageReportChartsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme } = useTheme()
  const { customization } = useThemeCustomization()
  const barRadius =
    useThemeRadiusPx(
      '--radius-sm',
      `${customization.preset}:${customization.radius}`
    ) ?? 4
  const userRole = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = Boolean(userRole && userRole >= ROLE.ADMIN)
  const { config: currencyConfig } = getCurrencyDisplay()
  const quotaPerUnit = currencyConfig.quotaPerUnit || 500000

  const [report, setReport] = useState<UsageReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [metric, setMetric] = useState<ReportMetric>('cost')
  const [themeReady, setThemeReady] = useState(false)

  useEffect(() => {
    const updateTheme = async () => {
      setThemeReady(false)
      if (!themeManagerPromise) {
        themeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      setThemeReady(true)
    }
    void updateTheme()
  }, [resolvedTheme])

  useEffect(() => {
    const controller = new AbortController()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true)
    setError(false)

    const range = computeTimeRange(
      getDefaultDays(props.filters.time_granularity),
      props.filters.start_timestamp,
      props.filters.end_timestamp
    )
    const params = {
      start_timestamp: range.start_timestamp,
      end_timestamp: range.end_timestamp,
      ...(props.filters.username?.trim()
        ? { username: props.filters.username.trim() }
        : {}),
    }

    void getUsageReport(params, isAdmin)
      .then((res) => {
        if (controller.signal.aborted) return
        if (res?.success && res.data) {
          setReport(res.data)
        } else {
          setReport(null)
          setError(true)
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setReport(null)
        setError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [props.filters, isAdmin])

  const colors = getDashboardChartColors(3)
  const summary = report?.summary
  const hitRate = summary ? getCacheHitRate(summary) : 0
  const totalCostDisplay = summary
    ? formatMoneyFromQuota(summary.quota, quotaPerUnit, locale)
    : '--'

  const statItems = [
    {
      key: 'requests',
      title: t('Requests'),
      value: summary ? formatNumber(summary.requests, locale) : '--',
      desc: t('Metric summary'),
      icon: Hash,
      tone: 'chart-1' as const,
    },
    {
      key: 'cost',
      title: t('Total Cost'),
      value: totalCostDisplay,
      desc: t('Converted cost'),
      icon: WalletCards,
      tone: 'chart-2' as const,
    },
    {
      key: 'total-tokens',
      title: t('Total Tokens'),
      value: summary ? formatCompactNumber(summary.total_tokens, locale) : '--',
      desc: t('Tokens'),
      icon: Layers,
      tone: 'chart-3' as const,
    },
    {
      key: 'cache-tokens',
      title: t('Cache Tokens'),
      value: summary ? formatCompactNumber(summary.cache_tokens, locale) : '--',
      desc: t('Cache read tokens'),
      icon: ArrowDownToLine,
      tone: 'chart-4' as const,
    },
    {
      key: 'completion-tokens',
      title: t('Completion Tokens'),
      value: summary
        ? formatCompactNumber(summary.completion_tokens, locale)
        : '--',
      desc: t('Completion tokens total'),
      icon: ArrowUpFromLine,
      tone: 'chart-5' as const,
    },
    {
      key: 'cache-rate',
      title: t('Cache Hit Rate'),
      value: summary ? `${hitRate.toFixed(1)}%` : '--',
      desc: t('Cache hit ratio'),
      icon: Gauge,
      tone: 'chart-1' as const,
    },
  ]

  let sectionTotalLabel = '--'
  if (metric === 'cost') {
    sectionTotalLabel = totalCostDisplay
  } else if (summary) {
    sectionTotalLabel =
      metric === 'tokens'
        ? formatCompactNumber(summary.total_tokens, locale)
        : formatNumber(summary.requests, locale)
  }

  return (
    <div className='space-y-3 sm:space-y-4'>
      <div className='overflow-hidden rounded-lg border'>
        <div className='divide-border/60 grid min-w-0 grid-cols-2 divide-x sm:grid-cols-3 lg:grid-cols-6'>
          {statItems.map((it) => {
            const Icon = it.icon
            return (
              <div
                key={it.key}
                role='group'
                aria-label={it.title}
                aria-busy={loading}
                className='min-w-0 px-2.5 py-1.5 sm:px-3 sm:py-4 xl:px-4'
              >
                <div className='flex min-w-0 items-center gap-1.5 sm:gap-2'>
                  <IconBadge
                    tone={it.tone}
                    size='stat'
                    className='size-4 rounded-sm sm:size-7 sm:rounded-md [&>svg]:size-2.5 sm:[&>svg]:size-3.5'
                  >
                    <Icon />
                  </IconBadge>
                  <div
                    className='text-muted-foreground truncate text-[11px] leading-4 font-medium tracking-wide uppercase sm:text-xs sm:tracking-wider'
                    title={it.title}
                  >
                    {it.title}
                  </div>
                </div>
                {loading ? (
                  <div className='mt-1 flex flex-col gap-1 sm:mt-2 sm:gap-1.5'>
                    <Skeleton className='h-5 w-16 sm:h-7 sm:w-20' />
                    <Skeleton className='hidden h-3.5 w-24 md:block' />
                  </div>
                ) : (
                  <>
                    <div className='text-foreground mt-1 max-w-full truncate font-mono text-base leading-tight font-bold tracking-tight tabular-nums sm:mt-2 sm:text-2xl sm:leading-normal'>
                      {it.value}
                    </div>
                    <div className='text-muted-foreground/60 mt-1 hidden text-xs md:block'>
                      {it.desc}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {error && (
        <div className='border-destructive/40 bg-destructive/10 text-destructive rounded-lg border px-4 py-3 text-sm'>
          {t('Failed to load usage report')}
        </div>
      )}

      <ReportSection
        title={t('API Key Usage Report')}
        totalLabel={sectionTotalLabel}
        icon={KeyRound}
        iconTone='chart-1'
        items={report?.api_keys ?? []}
        metric={metric}
        onMetricChange={setMetric}
        loading={loading}
        themeReady={themeReady}
        color={colors[0] ?? '#1664FF'}
        barRadius={barRadius}
        quotaPerUnit={quotaPerUnit}
        locale={locale}
        nameHeader={t('API Key')}
        showIdPrefix
        resolvedTheme={resolvedTheme ?? 'light'}
        presetKey={customization.preset}
      />

      <ReportSection
        title={t('Model Usage Report')}
        totalLabel={sectionTotalLabel}
        icon={Cpu}
        iconTone='chart-3'
        items={report?.models ?? []}
        metric={metric}
        onMetricChange={setMetric}
        loading={loading}
        themeReady={themeReady}
        color={colors[1] ?? '#1AC6FF'}
        barRadius={barRadius}
        quotaPerUnit={quotaPerUnit}
        locale={locale}
        nameHeader={t('Model')}
        resolvedTheme={resolvedTheme ?? 'light'}
        presetKey={customization.preset}
      />

      {isAdmin && (
        <ReportSection
          title={t('Channel Usage Report')}
          totalLabel={sectionTotalLabel}
          icon={Network}
          iconTone='chart-4'
          items={report?.channels ?? []}
          metric={metric}
          onMetricChange={setMetric}
          loading={loading}
          themeReady={themeReady}
          color={colors[2] ?? '#FF8A00'}
          barRadius={barRadius}
          quotaPerUnit={quotaPerUnit}
          locale={locale}
          nameHeader={t('Channel')}
          showIdPrefix
          resolvedTheme={resolvedTheme ?? 'light'}
          presetKey={customization.preset}
        />
      )}
    </div>
  )
}
