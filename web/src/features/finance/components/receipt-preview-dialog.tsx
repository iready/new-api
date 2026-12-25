import { ExternalLink, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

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
import { fetchOfflineReceipt } from '@/features/wallet/api'
import { getStatusConfig, PAYMENT_METHOD_NAMES } from '@/features/wallet/lib/billing'
import type { TopupRecord } from '@/features/wallet/types'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

export type FinanceTopupOrder = TopupRecord & {
  username?: string
  operate_username?: string
}

type ReceiptPreviewDialogProps = {
  order: FinanceTopupOrder | null
  onOpenChange: (open: boolean) => void
  onApprove: (tradeNo: string) => void
  onReject: (order: FinanceTopupOrder) => void
  busy?: boolean
}

export function ReceiptPreviewDialog({
  order,
  onOpenChange,
  onApprove,
  onReject,
  busy,
}: ReceiptPreviewDialogProps) {
  const { t } = useTranslation()
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!order?.trade_no || !order.receipt_image) {
      setImageUrl(null)
      setError(false)
      return
    }
    let revoked = false
    let objectUrl: string | null = null
    setLoading(true)
    setError(false)
    fetchOfflineReceipt(order.trade_no)
      .then((blob) => {
        if (revoked) return
        objectUrl = URL.createObjectURL(blob)
        setImageUrl(objectUrl)
      })
      .catch((err) => {
        if (revoked) return
        setError(true)
        handleServerError(err, t('Failed to load receipt'))
      })
      .finally(() => {
        if (!revoked) setLoading(false)
      })
    return () => {
      revoked = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [order?.trade_no, order?.receipt_image, t])

  const isPending = order?.status === 'pending'

  return (
    <Dialog open={Boolean(order)} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>{t('Receipt preview & review')}</DialogTitle>
          {order && (
            <DialogDescription className='font-mono text-xs'>
              {order.trade_no}
            </DialogDescription>
          )}
        </DialogHeader>

        {order && (
          <div className='grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]'>
            {/* Left: Receipt image */}
            <div className='bg-muted/30 flex min-h-72 max-h-[60vh] items-center justify-center overflow-auto rounded-lg border p-2'>
              {loading ? (
                <div className='text-muted-foreground flex items-center gap-2 text-sm'>
                  <Loader2 className='size-4 animate-spin' />
                  {t('Loading...')}
                </div>
              ) : error || !imageUrl ? (
                <div className='text-muted-foreground text-sm'>
                  {t('No receipt image available')}
                </div>
              ) : (
                <img
                  src={imageUrl}
                  alt={t('Payment receipt')}
                  className='max-h-[56vh] w-auto rounded object-contain'
                />
              )}
            </div>

            {/* Right: Order details */}
            <div className='flex flex-col justify-between gap-4'>
              <dl className='space-y-3 text-sm'>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground text-xs'>{t('User')}</dt>
                  <dd className='text-right font-medium'>
                    {order.username || `#${order.user_id}`}
                    {order.username && (
                      <span className='text-muted-foreground ml-1 text-xs font-normal'>
                        (#{order.user_id})
                      </span>
                    )}
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground text-xs'>{t('Amount')}</dt>
                  <dd className='text-right text-base font-semibold tabular-nums'>
                    ¥{String(order.amount)}
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground text-xs'>
                    {t('Payment method')}
                  </dt>
                  <dd className='text-right'>
                    {t(PAYMENT_METHOD_NAMES[order.payment_method] ?? order.payment_method)}
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground text-xs'>{t('Status')}</dt>
                  <dd>
                    <Badge variant={isPending ? 'warning' : 'secondary'}>
                      {t(
                        isPending
                          ? 'Pending review'
                          : getStatusConfig(order.status).label
                      )}
                    </Badge>
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground shrink-0 text-xs'>
                    {t('Transfer serial number')}
                  </dt>
                  <dd className='font-mono text-right text-xs break-all'>
                    {order.trans_no || '-'}
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground shrink-0 text-xs'>
                    {t('Remark')}
                  </dt>
                  <dd className='text-right text-xs break-all'>
                    {order.remark || '-'}
                  </dd>
                </div>
                <div className='flex items-start justify-between gap-2 border-b pb-2'>
                  <dt className='text-muted-foreground text-xs'>{t('Time')}</dt>
                  <dd className='text-right text-xs tabular-nums'>
                    {formatTimestampToDate(order.create_time)}
                  </dd>
                </div>
                {order.operate_explain && (
                  <div className='flex items-start justify-between gap-2'>
                    <dt className='text-muted-foreground shrink-0 text-xs'>
                      {t('Review note')}
                    </dt>
                    <dd className='text-right text-xs break-all'>
                      {order.operate_explain}
                    </dd>
                  </div>
                )}
              </dl>

              {imageUrl && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='w-full'
                  onClick={() => window.open(imageUrl, '_blank', 'noopener')}
                >
                  <ExternalLink className='mr-1.5 size-3.5' />
                  {t('Open original image')}
                </Button>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant='outline' size='sm' onClick={() => onOpenChange(false)}>
            {t('Close')}
          </Button>
          {order && isPending && (
            <>
              <Button
                variant='destructive'
                size='sm'
                disabled={busy}
                onClick={() => onReject(order)}
              >
                {t('Reject')}
              </Button>
              <Button
                size='sm'
                disabled={busy}
                onClick={() => onApprove(order.trade_no)}
              >
                {busy && <Loader2 className='mr-1.5 size-3.5 animate-spin' />}
                {t('Approve')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
