import { InvestorSessionProvider } from '@/lib/adminSession'
import { InvestorShell } from '@/components/layout/InvestorShell'

export default function InvestorLayout({ children }: { children: React.ReactNode }) {
  return (
    <InvestorSessionProvider>
      <InvestorShell>{children}</InvestorShell>
    </InvestorSessionProvider>
  )
}
