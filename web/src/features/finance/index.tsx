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
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { auditOfflineTopUp, isApiSuccess } from '@/features/wallet/api'
import { getStatusConfig, PAYMENT_METHOD_NAMES } from '@/features/wallet/lib/billing'
import { api } from '@/lib/api'
import { formatQuota, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  CreateDiffDialog,
  CreatePendingDialog,
  RejectOfflineDialog,
} from './components/finance-record-dialogs'
import {
  type FinanceTopupOrder,
  ReceiptPreviewDialog,
} from './components/receipt-preview-dialog'

type Tab = 'review' | 'flow' | 'ledger' | 'bills' | 'pending' | 'diff'

const tabs: { id: Tab; label: string; path: string; file: string }[] = [
  { id: 'review', label: 'Offline review', path: '', file: '' },
  { id: 'flow', label: 'Payment flow', path: '', file: '' },
  { id: 'ledger', label: 'Wallet ledger', path: '/api/finance/ledger', file: 'wallet-ledger.csv' },
  { id: 'bills', label: 'Call bills', path: '/api/finance/bills', file: 'call-bills.csv' },
  { id: 'pending', label: 'Pending checks', path: '/api/finance/pending', file: 'pending-checks.csv' },
  { id: 'diff', label: 'Reconciliation differences', path: '/api/finance/diff', file: 'reconciliation-diffs.csv' },
]

const LEDGER_KIND_LABELS: Record<string, string> = {
  topup: 'Top-up',
  consume: 'Consume',
  refund: 'Refund',
  adjust: 'Adjustment',
  redemption: 'Redemption',
  affiliate: 'Affiliate',
}

function renderUserCell(name: unknown, id: unknown) {
  const numId = Number(id)
  const label = typeof name === 'string' && name.trim() ? name.trim() : ''
  if (!label && (!Number.isFinite(numId) || numId <= 0)) return '-'
  return (
    <span className='whitespace-nowrap'>
      <span className='font-medium'>{label || `#${numId}`}</span>
      {label && Number.isFinite(numId) && numId > 0 && (
        <span className='text-muted-foreground ml-1 text-xs'>(#{numId})</span>
      )}
    </span>
  )
}

export function Finance() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Tab>('review')
  const [keywordDraft, setKeywordDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('all')
  const [orderStatus, setOrderStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [orders, setOrders] = useState<FinanceTopupOrder[]>([])
  const [total, setTotal] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [reviewBusy, setReviewBusy] = useState(false)

  const [previewOrder, setPreviewOrder] = useState<FinanceTopupOrder | null>(null)
  const [rejectOrder, setRejectOrder] = useState<FinanceTopupOrder | null>(null)
  const [pendingDialogOpen, setPendingDialogOpen] = useState(false)
  const [diffDialogOpen, setDiffDialogOpen] = useState(false)

  const refreshPendingCount = useCallback(async () => {
    try {
      const res = await api.get('/api/user/topup', {
        params: { p: 1, page_size: 1, payment_method: 'offline', status: 'pending' },
      })
      const body = requireServerSuccess(res.data) as { data?: { total?: number } }
      setPendingCount(body.data?.total ?? 0)
    } catch {
      // Badge count is advisory only.
    }
  }, [])

  const load = useCallback(async () => {
    const current = tabs.find((item) => item.id === tab)!
    setLoading(true)
    try {
      if (tab === 'review' || tab === 'flow') {
        const res = await api.get('/api/user/topup', {
          params: {
            p: page,
            page_size: pageSize,
            keyword: keyword || undefined,
            payment_method:
              tab === 'review'
                ? 'offline'
                : paymentMethod !== 'all'
                  ? paymentMethod
                  : undefined,
            status:
              tab === 'review'
                ? 'pending'
                : orderStatus !== 'all'
                  ? orderStatus
                  : undefined,
          },
        })
        const body = requireServerSuccess(res.data) as {
          data?: { items?: FinanceTopupOrder[]; total?: number }
        }
        const items = body.data?.items ?? []
        const count = body.data?.total ?? 0
        setOrders(items)
        setTotal(count)
        if (tab === 'review' && !keyword) {
          setPendingCount(count)
        }
        return
      }
      const res = await api.get(current.path, {
        params: {
          page,
          page_size: pageSize,
          keyword: keyword || undefined,
        },
      })
      const body = requireServerSuccess(res.data) as {
        data?: { items?: Record<string, unknown>[]; total?: number }
      }
      setRows(body.data?.items ?? [])
      setTotal(body.data?.total ?? 0)
    } catch (error) {
      handleServerError(error, t('Refresh the list and try again.'))
    } finally {
      setLoading(false)
    }
  }, [tab, page, pageSize, keyword, paymentMethod, orderStatus, t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void refreshPendingCount()
  }, [refreshPendingCount])

  const switchTab = (next: string) => {
    setTab(next as Tab)
    setPage(1)
  }

  const applySearch = () => {
    setPage(1)
    setKeyword(keywordDraft.trim())
  }

  const clearSearch = () => {
    setKeywordDraft('')
    setKeyword('')
    setPage(1)
  }

  const handleApprove = async (tradeNo: string) => {
    setReviewBusy(true)
    try {
      const response = await auditOfflineTopUp({
        trade_no: tradeNo,
        pass: true,
        explain: '',
      })
      if (!isApiSuccess(response)) {
        handleServerError(response, t('Failed to review offline topup'))
        return
      }
      toast.success(t('Offline topup approved'))
      setPreviewOrder(null)
      await Promise.all([load(), refreshPendingCount()])
    } catch (error) {
      handleServerError(error, t('Failed to review offline topup'))
    } finally {
      setReviewBusy(false)
    }
  }

  const handleRejectConfirm = async (tradeNo: string, reason: string) => {
    setReviewBusy(true)
    try {
      const response = await auditOfflineTopUp({
        trade_no: tradeNo,
        pass: false,
        explain: reason,
      })
      if (!isApiSuccess(response)) {
        handleServerError(response, t('Failed to review offline topup'))
        return
      }
      toast.success(t('Offline topup rejected'))
      setRejectOrder(null)
      setPreviewOrder(null)
      await Promise.all([load(), refreshPendingCount()])
    } catch (error) {
      handleServerError(error, t('Failed to review offline topup'))
    } finally {
      setReviewBusy(false)
    }
  }

  const download = async () => {
    const current = tabs.find((item) => item.id === tab)!
    if (!current.path) return
    try {
      const res = await api.get(`${current.path}/export`, {
        params: { keyword: keyword || undefined },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const link = document.createElement('a')
      link.href = url
      link.download = current.file
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      handleServerError(error, t('Export failed'))
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const isOrderTab = tab === 'review' || tab === 'flow'
  const currentListCount = isOrderTab ? orders.length : rows.length

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Finance management')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {tab === 'pending' && (
          <Button size='sm' onClick={() => setPendingDialogOpen(true)}>
            <Plus className='mr-1 size-3.5' />
            {t('Add pending check')}
          </Button>
        )}
        {tab === 'diff' && (
          <Button size='sm' onClick={() => setDiffDialogOpen(true)}>
            <Plus className='mr-1 size-3.5' />
            {t('Add reconciliation difference')}
          </Button>
        )}
        <Button
          variant='outline'
          size='sm'
          disabled={loading}
          onClick={() => void Promise.all([load(), refreshPendingCount()])}
        >
          {loading ? (
            <Spinner className='mr-1 size-3.5' />
          ) : (
            <RefreshCw className='mr-1 size-3.5' />
          )}
          {t('Refresh')}
        </Button>
        {!isOrderTab && (
          <Button variant='outline' size='sm' onClick={() => void download()}>
            <Download className='mr-1 size-3.5' />
            {t('Export')}
          </Button>
        )}
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='flex flex-col gap-4'>
          <Tabs value={tab} onValueChange={switchTab}>
            <TabsList className='flex-wrap'>
              {tabs.map((item) => (
                <TabsTrigger key={item.id} value={item.id} className='gap-1.5'>
                  <span>{t(item.label)}</span>
                  {item.id === 'review' && pendingCount > 0 && (
                    <Badge
                      variant='destructive'
                      className='h-4 min-w-4 px-1 text-[10px] tabular-nums'
                    >
                      {pendingCount}
                    </Badge>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {/* Unified filter bar */}
          <div className='flex flex-wrap items-center gap-2'>
            <div className='relative w-full sm:w-72'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                value={keywordDraft}
                onChange={(e) => setKeywordDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applySearch()
                }}
                placeholder={
                  isOrderTab
                    ? t('Search username, order no., or serial no.')
                    : t('Search username, user ID, or request ID')
                }
                className='h-8 pr-7 pl-8 text-xs'
              />
              {(keywordDraft || keyword) && (
                <button
                  type='button'
                  aria-label={t('Clear')}
                  onClick={clearSearch}
                  className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2'
                >
                  <X className='size-3.5' />
                </button>
              )}
            </div>
            <Button size='sm' variant='outline' className='h-8' onClick={applySearch}>
              {t('Search')}
            </Button>

            {tab === 'flow' && (
              <>
                <Select
                  value={paymentMethod}
                  onValueChange={(value) => {
                    if (!value) return
                    setPaymentMethod(value)
                    setPage(1)
                  }}
                >
                  <SelectTrigger size='sm' className='h-8 w-36 text-xs'>
                    <SelectValue placeholder={t('Payment method')} />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value='all'>{t('All methods')}</SelectItem>
                      <SelectItem value='offline'>{t('Offline')}</SelectItem>
                      <SelectItem value='stripe'>Stripe</SelectItem>
                      <SelectItem value='creem'>Creem</SelectItem>
                      <SelectItem value='waffo'>Waffo</SelectItem>
                      <SelectItem value='balance'>{t('Balance')}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select
                  value={orderStatus}
                  onValueChange={(value) => {
                    if (!value) return
                    setOrderStatus(value)
                    setPage(1)
                  }}
                >
                  <SelectTrigger size='sm' className='h-8 w-32 text-xs'>
                    <SelectValue placeholder={t('Status')} />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value='all'>{t('All statuses')}</SelectItem>
                      <SelectItem value='pending'>{t('Pending review')}</SelectItem>
                      <SelectItem value='success'>{t('Success')}</SelectItem>
                      <SelectItem value='failed'>{t('Failed')}</SelectItem>
                      <SelectItem value='expired'>{t('Expired')}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </>
            )}

            <span className='text-muted-foreground ml-auto text-xs tabular-nums'>
              {t('{{count}} records', { count: total })}
            </span>
          </div>

          {/* Orders table (review / flow) */}
          {isOrderTab && (
            <div className='overflow-x-auto rounded-lg border'>
              <table className='w-full text-left text-sm'>
                <thead className='bg-muted/30 border-b text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 font-medium'>{t('Time')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('User')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Amount')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Payment method')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Status')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Order / Serial')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Receipt')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Remark')}</th>
                    {tab === 'review' && (
                      <th className='px-3 py-2.5 text-right font-medium'>{t('Actions')}</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {loading && orders.length === 0 ? (
                    <tr>
                      <td colSpan={tab === 'review' ? 9 : 8} className='text-muted-foreground h-28 text-center text-sm'>
                        <span className='inline-flex items-center gap-2'>
                          <Spinner className='size-4' />
                          {t('Loading...')}
                        </span>
                      </td>
                    </tr>
                  ) : orders.length === 0 ? (
                    <tr>
                      <td colSpan={tab === 'review' ? 9 : 8} className='text-muted-foreground h-28 text-center text-sm'>
                        {tab === 'review' ? t('No pending offline top-ups') : t('No records found')}
                      </td>
                    </tr>
                  ) : (
                    orders.map((order) => (
                      <tr key={order.trade_no} className='hover:bg-muted/20 border-t transition-colors'>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {formatTimestampToDate(order.create_time)}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(order.username, order.user_id)}
                        </td>
                        <td className='px-3 py-2.5 font-medium whitespace-nowrap tabular-nums'>
                          ¥{String(order.amount)}
                        </td>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap'>
                          {t(PAYMENT_METHOD_NAMES[order.payment_method] ?? order.payment_method)}
                        </td>
                        <td className='px-3 py-2.5 whitespace-nowrap'>
                          <Badge variant={order.status === 'pending' ? 'warning' : 'secondary'}>
                            {t(
                              order.status === 'pending'
                                ? 'Pending review'
                                : getStatusConfig(order.status).label
                            )}
                          </Badge>
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          <div className='font-mono break-all'>{order.trade_no}</div>
                          {order.trans_no && (
                            <div className='text-muted-foreground font-mono text-[11px] break-all'>
                              {order.trans_no}
                            </div>
                          )}
                        </td>
                        <td className='px-3 py-2.5 whitespace-nowrap'>
                          {order.receipt_image ? (
                            <Button
                              variant='outline'
                              size='xs'
                              onClick={() => setPreviewOrder(order)}
                            >
                              <ImageIcon className='mr-1 size-3' />
                              {t('View receipt')}
                            </Button>
                          ) : (
                            <span className='text-muted-foreground text-xs'>-</span>
                          )}
                        </td>
                        <td className='max-w-48 px-3 py-2.5 text-xs break-all'>
                          <div>{order.remark || '-'}</div>
                          {order.operate_explain && (
                            <div className='text-muted-foreground mt-0.5 text-[11px]'>
                              {order.operate_explain}
                              {order.operate_username ? ` · ${order.operate_username}` : ''}
                            </div>
                          )}
                        </td>
                        {tab === 'review' && (
                          <td className='px-3 py-2.5 text-right whitespace-nowrap'>
                            <div className='inline-flex items-center gap-1.5'>
                              <Button
                                size='xs'
                                disabled={reviewBusy}
                                onClick={() => void handleApprove(order.trade_no)}
                              >
                                {t('Approve')}
                              </Button>
                              <Button
                                size='xs'
                                variant='outline'
                                disabled={reviewBusy}
                                onClick={() => setRejectOrder(order)}
                              >
                                {t('Reject')}
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Ledger table */}
          {tab === 'ledger' && (
            <div className='overflow-x-auto rounded-lg border'>
              <table className='w-full text-left text-sm'>
                <thead className='bg-muted/30 border-b text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 font-medium'>{t('Time')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('User')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Type')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Amount')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Reason')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Operator')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Request ID')}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentListCount === 0 ? (
                    <tr>
                      <td colSpan={7} className='text-muted-foreground h-28 text-center text-sm'>
                        {loading ? t('Loading...') : t('No records found')}
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => {
                      const amount = Number(row.amount ?? 0)
                      const kindKey = String(row.kind ?? '')
                      return (
                        <tr key={String(row.id ?? idx)} className='hover:bg-muted/20 border-t'>
                          <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                            {formatTimestampToDate(Number(row.created_at ?? 0))}
                          </td>
                          <td className='px-3 py-2.5 text-xs'>
                            {renderUserCell(row.username, row.user_id)}
                          </td>
                          <td className='px-3 py-2.5 text-xs whitespace-nowrap'>
                            <Badge variant='outline'>
                              {t(LEDGER_KIND_LABELS[kindKey] ?? kindKey)}
                            </Badge>
                          </td>
                          <td
                            className={`px-3 py-2.5 font-medium whitespace-nowrap tabular-nums ${
                              amount < 0 ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {amount > 0 ? `+${formatQuota(amount)}` : formatQuota(amount)}
                          </td>
                          <td className='max-w-64 px-3 py-2.5 text-xs break-all'>
                            {String(row.reason ?? '-')}
                          </td>
                          <td className='px-3 py-2.5 text-xs'>
                            {renderUserCell(row.operator_name, row.operator_id)}
                          </td>
                          <td className='px-3 py-2.5 font-mono text-xs break-all'>
                            {String(row.request_id || '-')}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Call bills table */}
          {tab === 'bills' && (
            <div className='overflow-x-auto rounded-lg border'>
              <table className='w-full text-left text-sm'>
                <thead className='bg-muted/30 border-b text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 font-medium'>{t('Time')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('User')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Model')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Quota')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Tokens')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Request ID')}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentListCount === 0 ? (
                    <tr>
                      <td colSpan={6} className='text-muted-foreground h-28 text-center text-sm'>
                        {loading ? t('Loading...') : t('No records found')}
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr key={String(row.id ?? idx)} className='hover:bg-muted/20 border-t'>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {formatTimestampToDate(Number(row.created_at ?? 0))}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(row.username, row.user_id)}
                        </td>
                        <td className='px-3 py-2.5 font-mono text-xs'>
                          {String(row.model_name ?? '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs font-medium whitespace-nowrap tabular-nums'>
                          {formatQuota(Number(row.quota ?? 0))}
                        </td>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {Number(row.prompt_tokens ?? 0)} / {Number(row.completion_tokens ?? 0)}
                        </td>
                        <td className='px-3 py-2.5 font-mono text-xs break-all'>
                          {String(row.request_id || '-')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Pending checks table */}
          {tab === 'pending' && (
            <div className='overflow-x-auto rounded-lg border'>
              <table className='w-full text-left text-sm'>
                <thead className='bg-muted/30 border-b text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 font-medium'>{t('Time')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('User')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Request ID')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Task')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Next check')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Note')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Operator')}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentListCount === 0 ? (
                    <tr>
                      <td colSpan={7} className='text-muted-foreground h-28 text-center text-sm'>
                        {loading ? t('Loading...') : t('No records found')}
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr key={String(row.id ?? idx)} className='hover:bg-muted/20 border-t'>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {formatTimestampToDate(Number(row.manual_at ?? row.created_at ?? 0))}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(row.username, row.user_id)}
                        </td>
                        <td className='px-3 py-2.5 font-mono text-xs break-all'>
                          {String(row.request_id || '-')}
                        </td>
                        <td className='px-3 py-2.5 font-mono text-xs break-all'>
                          {String(row.task_id || '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {Number(row.next_check_at ?? 0) > 0
                            ? formatTimestampToDate(Number(row.next_check_at))
                            : '-'}
                        </td>
                        <td className='max-w-64 px-3 py-2.5 text-xs break-all'>
                          {String(row.note || '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(row.operator_name, row.operator_id)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Reconciliation differences table */}
          {tab === 'diff' && (
            <div className='overflow-x-auto rounded-lg border'>
              <table className='w-full text-left text-sm'>
                <thead className='bg-muted/30 border-b text-xs'>
                  <tr>
                    <th className='px-3 py-2.5 font-medium'>{t('Time')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('User')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Request ID')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Expected amount')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Actual amount')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Reason')}</th>
                    <th className='px-3 py-2.5 font-medium'>{t('Operator')}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentListCount === 0 ? (
                    <tr>
                      <td colSpan={7} className='text-muted-foreground h-28 text-center text-sm'>
                        {loading ? t('Loading...') : t('No records found')}
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => (
                      <tr key={String(row.id ?? idx)} className='hover:bg-muted/20 border-t'>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {formatTimestampToDate(Number(row.created_at ?? 0))}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(row.username, row.user_id)}
                        </td>
                        <td className='px-3 py-2.5 font-mono text-xs break-all'>
                          {String(row.request_id || '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {String(row.expected || '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs whitespace-nowrap tabular-nums'>
                          {String(row.actual || '-')}
                        </td>
                        <td className='max-w-64 px-3 py-2.5 text-xs break-all'>
                          {String(row.reason || '-')}
                        </td>
                        <td className='px-3 py-2.5 text-xs'>
                          {renderUserCell(row.operator_name, row.operator_id)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination bar */}
          <div className='flex flex-wrap items-center justify-between gap-2 pt-1 text-xs'>
            <div className='text-muted-foreground flex items-center gap-2'>
              <span>{t('Rows per page')}</span>
              <Select
                value={String(pageSize)}
                onValueChange={(value) => {
                  const next = Number(value)
                  if (Number.isFinite(next) && next > 0) {
                    setPageSize(next)
                    setPage(1)
                  }
                }}
              >
                <SelectTrigger size='sm' className='h-7 w-20 text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {[10, 20, 50, 100].map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className='flex items-center gap-2 tabular-nums'>
              <span className='text-muted-foreground'>
                {t('Page {{page}} of {{total}}', { page, total: totalPages })}
              </span>
              <Button
                variant='outline'
                size='icon-sm'
                disabled={page <= 1 || loading}
                aria-label={t('Previous page')}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className='size-4' />
              </Button>
              <Button
                variant='outline'
                size='icon-sm'
                disabled={page >= totalPages || loading}
                aria-label={t('Next page')}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <ChevronRight className='size-4' />
              </Button>
            </div>
          </div>
        </div>
      </SectionPageLayout.Content>

      <ReceiptPreviewDialog
        order={previewOrder}
        onOpenChange={(open) => {
          if (!open) setPreviewOrder(null)
        }}
        onApprove={(tradeNo) => void handleApprove(tradeNo)}
        onReject={(order) => setRejectOrder(order)}
        busy={reviewBusy}
      />

      <RejectOfflineDialog
        order={rejectOrder}
        onOpenChange={(open) => {
          if (!open) setRejectOrder(null)
        }}
        onConfirm={handleRejectConfirm}
        busy={reviewBusy}
      />

      <CreatePendingDialog
        open={pendingDialogOpen}
        onOpenChange={setPendingDialogOpen}
        onSuccess={load}
      />

      <CreateDiffDialog
        open={diffDialogOpen}
        onOpenChange={setDiffDialogOpen}
        onSuccess={load}
      />
    </SectionPageLayout>
  )
}
