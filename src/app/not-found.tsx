'use client'

import Link from 'next/link'
import { useLanguage } from '@/lib/i18n'

export default function NotFound() {
  const { t } = useLanguage()

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#071426] p-6 text-white">
      <div className="w-full max-w-md rounded-xl border border-[#c5a45e]/30 bg-[#10243b] p-8 text-center">
        <p className="text-5xl font-bold text-[#d4b46a]">404</p>
        <h1 className="mt-4 text-xl font-semibold text-[#d4b46a]">{t("Something went wrong.")}</h1>
        <Link
          href="/"
          className="mt-6 inline-block rounded-lg bg-[#d4b46a] px-5 py-2.5 text-sm font-semibold text-[#071426] hover:opacity-90"
        >
          {t("Back to sign in")}
        </Link>
      </div>
    </main>
  )
}
