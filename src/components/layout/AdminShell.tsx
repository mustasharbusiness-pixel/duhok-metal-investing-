'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useLanguage } from '@/lib/i18n'
import { supabase } from '@/lib/supabase'
import { useAdminSession } from '@/lib/adminSession'
import { FullScreenLoading } from '@/components/ui/LoadingState'
import { TickerTape } from '@/components/market/TickerTape'

type NavItem = { label: string; href: string }

const navItems: NavItem[] = [
  { label: 'Dashboard', href: '/admin' },
  { label: 'Investors', href: '/admin/investors' },
  { label: 'Assets', href: '/admin/assets' },
  { label: 'Operations', href: '/admin/operations' },
  { label: 'Deposits', href: '/admin/deposits' },
  { label: 'Withdrawals', href: '/admin/withdrawals' },
  { label: 'Fund custody', href: '/admin/custody' },
  { label: 'Audit log', href: '/admin/audit' },
]

/** Shared chrome for every /admin/* page: persistent sidebar nav (so moving between sections
 *  no longer requires returning to the dashboard each time), a topbar with the signed-in email
 *  and sign-out, and the single admin auth/role check for the whole section. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage()
  const router = useRouter()
  const pathname = usePathname()
  const { session, loading } = useAdminSession()

  async function logout() {
    await supabase.auth.signOut()
    router.replace('/')
  }

  if (loading || !session) {
    return <FullScreenLoading label={t('Loading DMEX dashboard...')} />
  }

  return (
    <div className="min-h-screen bg-brand-navy text-ink lg:flex">
      <aside className="flex flex-col border-b border-brand-gold-dark/30 px-4 py-5 lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r lg:px-5 lg:py-6">
        <div className="px-1">
          <p className="text-xl font-bold tracking-widest text-brand-gold">{t('DMEX')}</p>
          <p className="mt-1 text-xs text-ink-muted">{t('Investment Portfolio Management')}</p>
        </div>

        <nav className="mt-6 flex flex-1 flex-col gap-1 overflow-x-auto lg:overflow-visible">
          <div className="flex gap-1 lg:flex-col">
            {navItems.map((item) => {
              const active = item.href === '/admin' ? pathname === '/admin' : pathname.startsWith(item.href)
              return (
                <button
                  key={item.href}
                  onClick={() => router.push(item.href)}
                  className={`whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-sm transition ${
                    active
                      ? 'bg-brand-surface-hover font-semibold text-brand-gold'
                      : 'text-ink-soft hover:bg-brand-surface hover:text-brand-gold'
                  }`}
                  aria-current={active ? 'page' : undefined}
                >
                  {t(item.label)}
                </button>
              )
            })}
          </div>
        </nav>

        <div className="mt-6 hidden flex-col gap-2 border-t border-hairline pt-4 lg:flex">
          <p className="truncate text-xs text-ink-muted" title={session.email}>
            {session.email}
          </p>
          <button
            onClick={logout}
            className="rounded-lg border border-hairline-strong px-3 py-2 text-xs transition hover:border-brand-gold"
          >
            {t('Sign Out')}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-end gap-3 border-b border-brand-gold-dark/30 px-6 py-3 lg:hidden">
          <span className="truncate text-sm text-ink-soft">{session.email}</span>
          <button
            onClick={logout}
            className="rounded-lg border border-hairline-strong px-3 py-1.5 text-xs transition hover:border-brand-gold"
          >
            {t('Sign Out')}
          </button>
        </header>

        <TickerTape />

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  )
}
