'use client'

import { useLanguage } from '@/lib/i18n'

/** Full-screen loading state shown while a page's auth/role guard or first data fetch is pending.
 *  Replaces the plain "Loading X..." text every page used to render on its own. */
export function FullScreenLoading({ label }: { label?: string }) {
  const { t } = useLanguage()
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-navy text-white">
      <div className="flex flex-col items-center gap-4">
        <span
          aria-hidden="true"
          className="dmex-spinner h-8 w-8 rounded-full border-2 border-brand-gold border-t-transparent"
        />
        <p className="text-sm text-slate-400">{label ?? t('Loading...')}</p>
      </div>
    </main>
  )
}

/** Loading state for a page's own data fetch (after the section's auth check already passed).
 *  Unlike FullScreenLoading this doesn't force min-h-screen, so it sits correctly inside the
 *  admin/investor shell's content area instead of fighting its layout. */
export function SectionLoading({ label }: { label?: string }) {
  const { t } = useLanguage()
  return (
    <div className="flex items-center gap-3 p-10 text-sm text-slate-400">
      <span
        aria-hidden="true"
        className="dmex-spinner h-5 w-5 rounded-full border-2 border-brand-gold border-t-transparent"
      />
      {label ?? t('Loading...')}
    </div>
  )
}

/** Inline skeleton rows for a table/section that's still loading, so content doesn't pop in
 *  against an otherwise-empty page. */
export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="dmex-skeleton h-10 rounded-lg bg-brand-surface-hover/60" />
      ))}
    </div>
  )
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="p-4 text-sm text-slate-400">{children}</p>
}
