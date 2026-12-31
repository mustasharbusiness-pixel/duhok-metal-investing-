import { AdminSessionProvider } from '@/lib/adminSession'
import { AdminShell } from '@/components/layout/AdminShell'

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminSessionProvider>
      <AdminShell>{children}</AdminShell>
    </AdminSessionProvider>
  )
}
