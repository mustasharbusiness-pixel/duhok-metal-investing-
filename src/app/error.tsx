'use client'

import { useLanguage } from '@/lib/i18n'
import { logError } from '@/lib/logger'
import { useEffect } from 'react'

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
    <main className="flex min-h-screen items-center justify-center bg-[#071426] p-6 text-white">
      <div className="w-full max-w-md rounded-xl border border-[#c5a45e]/30 bg-[#10243b] p-8 text-center">
        <h1 className="text-2xl font-bold text-[#d4b46a]">{t("Something went wrong.")}</h1>
        <p className="mt-3 text-sm text-slate-400">{t("Unknown error.")}</p>
        {error.digest && (
          <p className="mt-2 font-mono text-xs text-slate-500">{error.digest}</p>
        )}
        <button
          type="button"
          onClick={reset}
          className="mt-6 rounded-lg bg-[#d4b46a] px-5 py-2.5 text-sm font-semibold text-[#071426] hover:opacity-90"
        >
          {t("Refresh Data")}
        </button>
      </div>
    </main>
  )
}
