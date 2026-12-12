import { lazy, Suspense } from 'react'
import { Navigate } from 'react-router-dom'
import { LoadingState } from '@/components/tracklist/EmptyState'
import { useAdminAccess } from '@/lib/adminAccess'

// Split into its own chunk: it is only fetched once access is granted, so regular users never
// download the Admin Panel's code.
const AdminView = lazy(() => import('@/views/AdminView').then((m) => ({ default: m.AdminView })))

/** `/admin`: the panel for allowed hosts / verified admins, otherwise straight back home. */
export function AdminRoute() {
  const { allowed, checking } = useAdminAccess()
  if (checking) return <LoadingState />
  if (!allowed) return <Navigate to="/" replace />
  return (
    <Suspense fallback={<LoadingState />}>
      <AdminView />
    </Suspense>
  )
}
