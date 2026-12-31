'use client'

import Link from 'next/link'
import { useLanguage } from '@/lib/i18n'

export default function NotFound() {
  const { t } = useLanguage()

  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-navy p-6 text-white">
      <div className="w-full max-w-md rounded-xl border border-brand-gold-dark/30 bg-brand-surface p-8 text-center">
        <p className="text-5xl font-bold text-brand-gold">404</p>
        <h1 className="mt-4 text-xl font-semibold text-brand-gold">{t("Page not found.")}</h1>
        <Link
          href="/"
          className="mt-6 inline-block rounded-lg bg-brand-gold px-5 py-2.5 text-sm font-semibold text-brand-navy hover:bg-brand-gold-hover"
        >
          {t("Back to sign in")}
        </Link>
      </div>
    </main>
  )
}
