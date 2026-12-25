import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getCurrencyDisplay } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'

import { isApiSuccess, submitOfflineTopUp } from '../../api'

interface OfflineTopUpDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userId: number
  username: string
}

function paySymbol(): string {
  const { meta } = getCurrencyDisplay()
  if (meta.kind === 'currency' || meta.kind === 'custom') return meta.symbol
  return ''
}

export function OfflineTopUpDialog({
  open,
  onOpenChange,
  userId,
  username,
}: OfflineTopUpDialogProps) {
  const { t } = useTranslation()
  const [amount, setAmount] = useState('')
  const [transNo, setTransNo] = useState('')
  const [remark, setRemark] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const symbol = paySymbol()
  const amountOk = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/.test(amount.trim()) && Number(amount) > 0

  const submit = async () => {
    if (!amountOk) {
      toast.error(t('Enter the amount to pay'))
      return
    }
    const form = new FormData()
    form.set('user_id', String(userId))
    form.set('amount', amount.trim())
    form.set('trans_no', transNo.trim())
    form.set('remark', remark.trim())
    if (file) {
      form.set('receipt', file)
    }
    setSubmitting(true)
    try {
      const response = await submitOfflineTopUp(form)
      if (!isApiSuccess(response)) {
        handleServerError(response, t('Failed to submit offline topup'))
        return
      }
      toast.success(t('Offline topup submitted. Waiting for review.'))
      setAmount('')
      setTransNo('')
      setRemark('')
      setFile(null)
      onOpenChange(false)
    } catch (error) {
      handleServerError(error, t('Failed to submit offline topup'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Offline transfer for {{username}}', { username })}
      description={t(
        'Record the transfer for this user. Quota is added after approval. The receipt is optional.'
      )}
    >
      <div className='space-y-3'>
        <div className='space-y-1.5'>
          <Label htmlFor='offline-amount'>{t('Amount to pay:')}</Label>
          <div className='relative'>
            {symbol ? (
              <span className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm'>
                {symbol}
              </span>
            ) : null}
            <Input
              id='offline-amount'
              type='text'
              inputMode='decimal'
              value={amount}
              onChange={(e) => {
                const value = e.target.value
                if (value === '' || /^\d{0,12}(\.\d{0,12})?$/.test(value)) {
                  setAmount(value)
                }
              }}
              className={symbol ? 'pl-8' : undefined}
              placeholder={t('Any amount')}
            />
          </div>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='offline-trans-no'>{t('Transfer serial number')}</Label>
          <Input
            id='offline-trans-no'
            value={transNo}
            onChange={(e) => setTransNo(e.target.value)}
            maxLength={64}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='offline-remark'>{t('Remark')}</Label>
          <Textarea
            id='offline-remark'
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            maxLength={200}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='offline-receipt'>{t('Receipt image')}</Label>
          <Input
            id='offline-receipt'
            type='file'
            accept='image/jpeg,image/png,image/webp'
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className='flex justify-end'>
          <Button onClick={submit} disabled={submitting}>
            {submitting ? t('Processing...') : t('Submit')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
