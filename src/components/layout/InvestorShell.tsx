'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useLanguage } from '@/lib/i18n'
import { supabase } from '@/lib/supabase'
import { useInvestorSession } from '@/lib/adminSession'
import { FullScreenLoading } from '@/components/ui/LoadingState'
import { TickerTape } from '@/components/market/TickerTape'

/** Shared chrome for /investor/*: topbar with the two investor pages always reachable (the
 *  deposit page previously had no way back except the browser's back button), plus the single
 *  investor auth/role check for the whole section. */
export function InvestorShell({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage()
  const router = useRouter()
  const pathname = usePathname()
  const { session, loading } = useInvestorSession()

  async function logout() {
    await supabase.auth.signOut()
    router.replace('/')
  }

  if (loading || !session) {
    return <FullScreenLoading label={t('Loading your account...')} />
  }

  return (
    <main className="min-h-screen bg-brand-navy text-ink">
      <TickerTape />

      <div className="mx-auto max-w-2xl px-5 py-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-brand-gold">{t('DMEX')}</h1>
            <p className="text-ink-soft">{session.fullName}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => router.push('/investor')}
              className={`rounded-lg border px-4 py-2 text-sm transition ${
                pathname === '/investor'
                  ? 'border-brand-gold bg-brand-surface-hover text-brand-gold'
                  : 'border-brand-gold-dark/40 text-brand-gold hover:bg-brand-surface'
              }`}
            >
              {t('Dashboard')}
            </button>
            <button
              onClick={() => router.push('/investor/deposit')}
              className={`rounded-lg border px-4 py-2 text-sm transition ${
                pathname === '/investor/deposit'
                  ? 'border-brand-gold bg-brand-surface-hover text-brand-gold'
                  : 'border-brand-gold-dark/40 text-brand-gold hover:bg-brand-surface'
              }`}
            >
              {t('Deposit')}
            </button>
            <button
              onClick={logout}
              className="rounded-lg border border-hairline-strong px-4 py-2 text-sm transition hover:border-brand-gold"
            >
              {t('Sign out')}
            </button>
          </div>
        </header>

        {children}
      </div>
    </main>
  )
}
