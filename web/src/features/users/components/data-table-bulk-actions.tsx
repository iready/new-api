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
import { type Table } from '@tanstack/react-table'
import { Power, PowerOff, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTableBulkActions as BulkActionsToolbar } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { AdminUserBatchAction } from '@/features/auth/secure-verification'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import { useAuthStore } from '@/stores/auth-store'

import { manageUsersBatch } from '../api'
import { ERROR_MESSAGES, USER_ROLE, isUserDeleted } from '../constants'
import type { User } from '../types'
import { useUsers } from './users-provider'

interface DataTableBulkActionsProps {
  table: Table<User>
}

export function DataTableBulkActions({ table }: DataTableBulkActionsProps) {
  const { t } = useTranslation()
  const { requestVerification, triggerRefresh, verificationActive } = useUsers()
  const me = useAuthStore((state) => state.auth.user)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const selectedUsers = table
    .getFilteredSelectedRowModel()
    .rows.map((row) => row.original)
  const targets = selectedUsers.filter(
    (user) =>
      !isUserDeleted(user) && user.role !== USER_ROLE.ROOT && user.id !== me?.id
  )

  const run = async (action: AdminUserBatchAction) => {
    const skipped = selectedUsers.length - targets.length
    if (targets.length === 0) {
      toast.error(
        t('{{count}} selected users were skipped', { count: skipped })
      )
      return
    }
    if (skipped > 0) {
      toast.message(
        t('{{count}} selected users were skipped', { count: skipped })
      )
    }
    const ids = targets.map((user) => user.id).sort((a, b) => a - b)
    setBusy(true)
    try {
      const proof = await requestVerification({
        scope: 'admin.user.batch',
        context: { action, user_ids: ids },
        title: t('Verify to change selected users'),
        description: t(
          'Confirm your identity before changing {{count}} selected users.',
          { count: ids.length }
        ),
      })
      if (!proof) return
      const result = await manageUsersBatch(ids, action, proof.proof_token)
      if (result.success) {
        toast.success(t('Changed {{count}} users', { count: ids.length }))
        table.resetRowSelection()
        setDeleteOpen(false)
        triggerRefresh()
      } else {
        handleServerError(result, t('Failed to {{action}} user', { action }))
      }
    } catch (error) {
      handleServerError(
        AuthOperationError.from(error),
        t(ERROR_MESSAGES.UNEXPECTED)
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <BulkActionsToolbar table={table} entityName='user'>
        <BulkButton
          label={t('Enable selected users')}
          onClick={() => run('enable')}
          disabled={busy}
        >
          <Power />
        </BulkButton>
        <BulkButton
          label={t('Disable selected users')}
          onClick={() => run('disable')}
          disabled={busy}
        >
          <PowerOff />
        </BulkButton>
        <BulkButton
          label={t('Delete selected users')}
          onClick={() => setDeleteOpen(true)}
          disabled={busy}
          destructive
        >
          <Trash2 />
        </BulkButton>
      </BulkActionsToolbar>

      <ConfirmDialog
        open={deleteOpen && !verificationActive}
        onOpenChange={setDeleteOpen}
        title={t('Are you sure?')}
        desc={t(
          'Permanently delete {{count}} selected users? This cannot be undone.',
          { count: targets.length }
        )}
        confirmText={busy ? t('Deleting...') : t('Delete')}
        destructive
        isLoading={busy}
        handleConfirm={() => run('delete')}
      />
    </>
  )
}

function BulkButton(props: {
  label: string
  onClick: () => void
  disabled?: boolean
  destructive?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={props.destructive ? 'destructive' : 'outline'}
            size='icon'
            className='size-8'
            onClick={props.onClick}
            disabled={props.disabled}
            aria-label={props.label}
          />
        }
      >
        {props.children}
        <span className='sr-only'>{props.label}</span>
      </TooltipTrigger>
      <TooltipContent>
        <p>{props.label}</p>
      </TooltipContent>
    </Tooltip>
  )
}
