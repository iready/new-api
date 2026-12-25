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
import { createFileRoute, redirect } from '@tanstack/react-router'

import { UpstreamAccounts } from '@/features/upstream-accounts'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

function RouteError({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error)
  const stack = error instanceof Error ? error.stack : ''
  return (
    <div className='mx-auto max-w-3xl p-6 text-sm'>
      <div className='font-medium'>Upstream accounts failed to render</div>
      <div className='text-muted-foreground mt-2'>{message}</div>
      {stack ? (
        <details className='mt-4'>
          <summary className='cursor-pointer'>Details</summary>
          <pre className='mt-2 overflow-auto text-xs whitespace-pre-wrap'>{stack}</pre>
        </details>
      ) : null}
    </div>
  )
}

export const Route = createFileRoute('/_authenticated/upstream-accounts/')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: UpstreamAccounts,
  errorComponent: RouteError,
})
