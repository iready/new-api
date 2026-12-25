import { Loader2 } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { FinanceTopupOrder } from './receipt-preview-dialog'

const REJECT_PRESETS = [
  'Payment not received',
  'Transfer amount mismatch',
  'Receipt screenshot is unclear',
  'Duplicate transfer serial number',
] as const

export function RejectOfflineDialog(props: {
  order: FinanceTopupOrder | null
  onOpenChange: (open: boolean) => void
  onConfirm: (tradeNo: string, reason: string) => Promise<void>
  busy?: boolean
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (props.order) setReason('')
  }, [props.order])

  const submit = async () => {
    if (!props.order) return
    const trimmed = reason.trim()
    if (!trimmed) {
      toast.error(t('Please provide a rejection reason'))
      return
    }
    await props.onConfirm(props.order.trade_no, trimmed)
  }

  return (
    <Dialog open={Boolean(props.order)} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('Reject offline topup')}</DialogTitle>
          {props.order && (
            <DialogDescription>
              {props.order.username || `#${props.order.user_id}`} · ¥
              {String(props.order.amount)} · {props.order.trade_no}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className='space-y-3'>
          <div className='flex flex-wrap gap-1.5'>
            {REJECT_PRESETS.map((key) => {
              const label = t(key)
              return (
                <Button
                  key={key}
                  type='button'
                  variant='outline'
                  size='xs'
                  onClick={() => setReason(label)}
                >
                  {label}
                </Button>
              )
            })}
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='reject-reason' className='text-xs'>
              {t('Rejection reason')}
            </Label>
            <Textarea
              id='reject-reason'
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('Enter rejection reason (visible to user)')}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            variant='outline'
            size='sm'
            disabled={props.busy}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            variant='destructive'
            size='sm'
            disabled={props.busy || !reason.trim()}
            onClick={() => void submit()}
          >
            {props.busy && <Loader2 className='mr-1.5 size-3.5 animate-spin' />}
            {t('Confirm reject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CreatePendingDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [userInput, setUserInput] = useState('')
  const [requestId, setRequestId] = useState('')
  const [taskId, setTaskId] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (props.open) {
      setUserInput('')
      setRequestId('')
      setTaskId('')
      setNote('')
    }
  }, [props.open])

  const submit = async () => {
    const trimmedUser = userInput.trim()
    const trimmedReq = requestId.trim()
    const trimmedNote = note.trim()
    if (!trimmedUser) {
      toast.error(t('Please enter user ID or username'))
      return
    }
    if (!trimmedReq) {
      toast.error(t('Please enter request ID'))
      return
    }
    if (!trimmedNote) {
      toast.error(t('Please enter a reason'))
      return
    }
    const numericId = /^\d+$/.test(trimmedUser) ? Number(trimmedUser) : 0
    setSaving(true)
    try {
      const res = await api.post('/api/finance/pending', {
        user_id: numericId,
        username: numericId > 0 ? '' : trimmedUser,
        request_id: trimmedReq,
        task_id: taskId.trim(),
        note: trimmedNote,
      })
      requireServerSuccess(res.data)
      toast.success(t('Pending check recorded'))
      props.onOpenChange(false)
      await props.onSuccess()
    } catch (error) {
      handleServerError(error, t('Failed to record pending check'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('Add pending check')}</DialogTitle>
          <DialogDescription>
            {t('Flag a request or async task for manual billing verification.')}
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-3'>
          <div className='space-y-1.5'>
            <Label htmlFor='pending-user' className='text-xs'>
              {t('User ID or username')}
            </Label>
            <Input
              id='pending-user'
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              placeholder={t('e.g. admin or 1')}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='pending-req' className='text-xs'>
              {t('Request ID')}
            </Label>
            <Input
              id='pending-req'
              value={requestId}
              onChange={(e) => setRequestId(e.target.value)}
              placeholder='req_...'
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='pending-task' className='text-xs'>
              {t('Task ID (optional)')}
            </Label>
            <Input
              id='pending-task'
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              placeholder={t('Optional async task ID')}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='pending-note' className='text-xs'>
              {t('Reason')}
            </Label>
            <Textarea
              id='pending-note'
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('Describe why manual check is needed')}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant='outline'
            size='sm'
            disabled={saving}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button size='sm' disabled={saving} onClick={() => void submit()}>
            {saving && <Loader2 className='mr-1.5 size-3.5 animate-spin' />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CreateDiffDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [userInput, setUserInput] = useState('')
  const [requestId, setRequestId] = useState('')
  const [expected, setExpected] = useState('')
  const [actual, setActual] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (props.open) {
      setUserInput('')
      setRequestId('')
      setExpected('')
      setActual('')
      setReason('')
    }
  }, [props.open])

  const submit = async () => {
    const trimmedUser = userInput.trim()
    const trimmedReq = requestId.trim()
    const trimmedExpected = expected.trim()
    const trimmedActual = actual.trim()
    const trimmedReason = reason.trim()
    if (!trimmedUser) {
      toast.error(t('Please enter user ID or username'))
      return
    }
    if (!trimmedReq) {
      toast.error(t('Please enter request ID'))
      return
    }
    if (!trimmedExpected || !trimmedActual) {
      toast.error(t('Please enter expected and actual amounts'))
      return
    }
    if (!trimmedReason) {
      toast.error(t('Please enter a reason'))
      return
    }
    const numericId = /^\d+$/.test(trimmedUser) ? Number(trimmedUser) : 0
    setSaving(true)
    try {
      const res = await api.post('/api/finance/diff', {
        user_id: numericId,
        username: numericId > 0 ? '' : trimmedUser,
        request_id: trimmedReq,
        expected: trimmedExpected,
        actual: trimmedActual,
        reason: trimmedReason,
      })
      requireServerSuccess(res.data)
      toast.success(t('Reconciliation difference recorded'))
      props.onOpenChange(false)
      await props.onSuccess()
    } catch (error) {
      handleServerError(error, t('Failed to record reconciliation difference'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('Add reconciliation difference')}</DialogTitle>
          <DialogDescription>
            {t('Record a discrepancy between expected and actual billed amounts.')}
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-3'>
          <div className='space-y-1.5'>
            <Label htmlFor='diff-user' className='text-xs'>
              {t('User ID or username')}
            </Label>
            <Input
              id='diff-user'
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              placeholder={t('e.g. admin or 1')}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='diff-req' className='text-xs'>
              {t('Request ID')}
            </Label>
            <Input
              id='diff-req'
              value={requestId}
              onChange={(e) => setRequestId(e.target.value)}
              placeholder='req_...'
            />
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='diff-expected' className='text-xs'>
                {t('Expected amount')}
              </Label>
              <Input
                id='diff-expected'
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                placeholder='0.00'
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='diff-actual' className='text-xs'>
                {t('Actual amount')}
              </Label>
              <Input
                id='diff-actual'
                value={actual}
                onChange={(e) => setActual(e.target.value)}
                placeholder='0.00'
              />
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='diff-reason' className='text-xs'>
              {t('Reason')}
            </Label>
            <Textarea
              id='diff-reason'
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('Describe the cause of this difference')}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            variant='outline'
            size='sm'
            disabled={saving}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button size='sm' disabled={saving} onClick={() => void submit()}>
            {saving && <Loader2 className='mr-1.5 size-3.5 animate-spin' />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
