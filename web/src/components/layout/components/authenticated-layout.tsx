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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CommandMenu } from '@/components/command-menu'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { AnimatedOutlet } from '@/components/page-transition'
import { SkipToMain } from '@/components/skip-to-main'
import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { LayoutProvider } from '@/context/layout-provider'
import { SearchProvider } from '@/context/search-provider'
import { exitImpersonation } from '@/features/users/api'
import { getCookie } from '@/lib/cookies'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { AppHeader } from './app-header'
import { AppSidebar } from './app-sidebar'

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

function impersonatedUsername(): string {
  const raw = getCookie('new_api_impersonating')
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function ImpersonationBanner() {
  const { t } = useTranslation()
  const username = impersonatedUsername()
  const [open, setOpen] = useState(false)
  const [exiting, setExiting] = useState(false)
  if (!username) return null

  const exit = async () => {
    setExiting(true)
    try {
      await exitImpersonation()
      window.location.reload()
    } catch (error) {
      handleServerError(error, t('Please try again later.'))
      setExiting(false)
      setOpen(false)
    }
  }

  return (
    <>
      <div className='flex items-center justify-between gap-3 border-b bg-amber-500/15 px-4 py-2 text-sm'>
        <span>
          {t('You are operating as {{username}}. Exit when finished.', {
            username,
          })}
        </span>
        <Button
          type='button'
          size='sm'
          variant='outline'
          onClick={() => setOpen(true)}
        >
          {t('Exit switch')}
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('Exit switch')}
        desc={t('Exit this switch and return to your own account?')}
        confirmText={t('Exit switch')}
        isLoading={exiting}
        handleConfirm={exit}
      />
    </>
  )
}

export function AuthenticatedLayout(props: AuthenticatedLayoutProps) {
  const defaultOpen = getCookie('sidebar_state') !== 'false'
  const signedIn = useAuthStore((s) => !!s.auth.user)
  // Unmount pages on sign-out, otherwise their queries refetch and toast "Session expired!" / "invalid access token"
  if (!signedIn) return null

  return (
    <LayoutProvider>
      <SearchProvider>
        <SidebarProvider defaultOpen={defaultOpen} className='flex-col'>
          <SkipToMain />
          <ImpersonationBanner />
          <AppHeader />
          <div className='flex min-h-0 w-full flex-1'>
            <AppSidebar />
            <SidebarInset
              id='content'
              className={cn(
                '@container/content',
                'h-[calc(100svh-var(--app-header-height,0px))]',
                'min-h-0 overflow-hidden',
                'peer-data-[variant=inset]:h-[calc(100svh-var(--app-header-height,0px)-(var(--spacing)*4))]'
              )}
            >
              {props.children ?? <AnimatedOutlet />}
            </SidebarInset>
          </div>
        </SidebarProvider>
        <CommandMenu />
      </SearchProvider>
    </LayoutProvider>
  )
}
