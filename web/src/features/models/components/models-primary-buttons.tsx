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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, MoreHorizontal, List, AlertCircle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCanEditModelPricing } from '@/features/model-pricing/api'
import { ROLE } from '@/lib/roles'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { clearUnpricedModels } from '../api'
import { modelsQueryKeys } from '../lib'
import { useModels } from './models-provider'

export function ModelsPrimaryButtons() {
  const { t } = useTranslation()
  const { setOpen, setCurrentRow } = useModels()
  const canPrice = useCanEditModelPricing()
  // The order is a site setting, which only the root user can save.
  const isRoot = useAuthStore(
    (state) => state.auth.user?.role === ROLE.SUPER_ADMIN
  )
  const client = useQueryClient()
  const [clearOpen, setClearOpen] = useState(false)
  const clearUnpriced = useMutation({
    mutationFn: async () => {
      const response = await clearUnpricedModels()
      if (!response.success) {
        throw createServerError(response, t('Failed to clear unpriced models'))
      }
      return response.data
    },
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: modelsQueryKeys.lists() })
      await client.invalidateQueries({ queryKey: ['channels'] })
      toast.success(
        t('Cleared {{count}} unpriced models', {
          count: result.deleted_count,
        })
      )
      setClearOpen(false)
    },
  })

  const handleCreateModel = () => {
    setCurrentRow(null)
    setOpen('create-model')
  }

  const handleMissingModels = () => {
    setOpen('missing-models')
  }

  const handleSync = () => {
    setOpen('sync-wizard')
  }

  const handlePrefillGroups = () => {
    setOpen('prefill-groups')
  }

  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Button onClick={handleSync} variant='outline' size='sm'>
        {t('Sync metadata')}
      </Button>
      {canPrice && (
        <Button
          onClick={() => setOpen('price-sync')}
          variant='outline'
          size='sm'
        >
          {t('Sync pricing')}
        </Button>
      )}
      {isRoot && (
        <Button
          onClick={() => setOpen('model-square-order')}
          variant='outline'
          size='sm'
        >
          {t('Model square order')}
        </Button>
      )}
      <Button
        onClick={() => setClearOpen(true)}
        variant='outline'
        size='sm'
      >
        {t('Clear unpriced models')}
      </Button>
      {/* Create Model */}
      <Button onClick={handleCreateModel} size='sm'>
        <Plus className='h-4 w-4' />
        {t('Add Model')}
      </Button>

      {/* More Actions */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant='outline' size='sm' aria-label={t('Open menu')} />
          }
        >
          <MoreHorizontal className='h-4 w-4' />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='w-56'>
          <DropdownMenuItem onClick={handleMissingModels}>
            {t('Missing Models')}
            <DropdownMenuShortcut>
              <AlertCircle className='h-4 w-4' />
            </DropdownMenuShortcut>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem onClick={handlePrefillGroups}>
            {t('Prefill Groups')}
            <DropdownMenuShortcut>
              <List className='h-4 w-4' />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={clearOpen}
        onOpenChange={(open) => {
          if (!clearUnpriced.isPending) setClearOpen(open)
        }}
        title={t('Clear unpriced models')}
        desc={t(
          'Remove models that show Unset price, and drop those names from channels? Priced models stay.'
        )}
        confirmText={t('Clear')}
        destructive
        isLoading={clearUnpriced.isPending}
        handleConfirm={() => clearUnpriced.mutate()}
      />
    </div>
  )
}
