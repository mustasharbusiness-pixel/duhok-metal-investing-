'use client'

import { useLanguage } from '@/lib/i18n'
import { logError } from '@/lib/logger'
import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const { t } = useLanguage()

  useEffect(() => {
    logError('app.error', error, { digest: error.digest })
  }, [error])

  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-navy p-6 text-white">
      <div className="w-full max-w-md rounded-xl border border-brand-gold-dark/30 bg-brand-surface p-8 text-center">
        <h1 className="text-2xl font-bold text-brand-gold">{t("Something went wrong.")}</h1>
        <p className="mt-3 text-sm text-slate-400">{t("Unknown error.")}</p>
        {error.digest && (
          <p className="mt-2 font-mono text-xs text-slate-500">{error.digest}</p>
        )}
        <Button type="button" onClick={reset} className="mt-6">
          {t("Refresh Data")}
        </Button>
      </div>
    </main>
  )
}
