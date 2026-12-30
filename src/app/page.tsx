'use client'

import { useLanguage } from '@/lib/i18n'
import { resolveLoginIdentifier } from '@/lib/iraqiPhone'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function LoginPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [resetMode, setResetMode] = useState(false)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setMessage('')

    const resolved = resolveLoginIdentifier(identifier)
    if (!resolved) {
      setError(
        t("Enter a valid email or Iraqi phone number (7504551368 or +9647504551368).")
      )
      setLoading(false)
      return
    }

    const { data, error: loginError } = await supabase.auth.signInWithPassword({
      email: resolved.email,
      password,
    })

    if (loginError || !data.user) {
      setError(loginError?.message || t("Login failed"))
      setLoading(false)
      return
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', data.user.id)
      .single()

    if (profileError || !profile) {
      setError(t("Could not load your account permissions."))
      await supabase.auth.signOut()
      setLoading(false)
      return
    }

    if (profile.is_active !== true) {
      setError(t("This account is inactive. Please contact an administrator."))
      await supabase.auth.signOut()
      setLoading(false)
      return
    }

    if (profile.role === 'admin') {
      router.replace('/admin')
    } else {
      router.replace('/investor')
    }
  }

  async function sendResetLink(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError('')
    setMessage('')

    const resolved = resolveLoginIdentifier(identifier)
    if (!resolved) {
      setError(
        t("Enter a valid email or Iraqi phone number (7504551368 or +9647504551368).")
      )
      setLoading(false)
      return
    }

    if (resolved.phone) {
      setMessage(
        t("For phone accounts, sign in and use Change password on your account page, or ask your administrator to reset it.")
      )
      setLoading(false)
      return
    }

    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      resolved.email,
      {
        redirectTo: `${window.location.origin}/auth/confirm`,
      }
    )

    if (resetError) {
      setError(resetError.message)
    } else {
      setMessage(t("Password reset link sent to your email."))
      setIdentifier('')
    }
    setLoading(false)
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#071426] px-5 py-10 text-white">
      <div className="w-full max-w-md rounded-2xl border border-[#b99a55]/30 bg-[#10243b] p-8 shadow-2xl">
        <div className="mb-8 text-center">
          <div className="mb-3 text-3xl font-bold tracking-widest text-[#d4b46a]">
            {t("DMEX")} </div>
          <h1 className="text-2xl font-semibold">{t("Investment Portfolio")}</h1>
          <p className="mt-2 text-sm text-slate-400">
            {t("Secure account access")} </p>
        </div>

        {!resetMode ? (
          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <label className="mb-2 block text-sm text-slate-300">
                {t("Email or Iraqi Phone")}
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full rounded-lg border border-slate-600 bg-[#071426] px-4 py-3 outline-none focus:border-[#d4b46a]"
                placeholder={t("7504551368 or +9647504551368 / Email")}
              />
              <p className="mt-2 text-xs text-slate-500">
                {t("Iraqi phone formats: 7504551368 or +9647504551368")}
              </p>
            </div>

            <div>
              <label className="mb-2 block text-sm text-slate-300">{t("Password")}</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-600 bg-[#071426] px-4 py-3 outline-none focus:border-[#d4b46a]"
                placeholder={t("Enter your password")}
              />
            </div>

            {error && (
              <p className="rounded-lg bg-red-950/60 p-3 text-sm text-red-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#c5a45e] px-4 py-3 font-semibold text-[#071426] transition hover:bg-[#dfc27e] disabled:opacity-50"
            >
              {loading ? t("Signing in...") : t("Sign In")}
            </button>

            <p className="mt-4 text-center">
              <button
                type="button"
                onClick={() => { setResetMode(true); setError(''); setMessage(''); }}
                className="text-sm text-[#d4b46a] hover:underline"
              >
                {t("Forgot your password?")} </button>
            </p>
          </form>
        ) : (
          <>
            <form onSubmit={sendResetLink} className="space-y-5">
              <div>
                <label className="mb-2 block text-sm text-slate-300">
                  {t("Email or Iraqi Phone")}
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full rounded-lg border border-slate-600 bg-[#071426] px-4 py-3 outline-none focus:border-[#d4b46a]"
                  placeholder={t("Enter your email for password reset")}
                />
              </div>

              {error && (
                <p className="rounded-lg bg-red-950/60 p-3 text-sm text-red-300">
                  {error}
                </p>
              )}

              {message && (
                <p className="rounded-lg bg-emerald-950/50 p-3 text-sm text-emerald-300">
                  {message}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#c5a45e] px-4 py-3 font-semibold text-[#071426] transition hover:bg-[#dfc27e] disabled:opacity-50"
              >
                {loading ? 'Sending...' : t("Send Reset Link")}
              </button>
            </form>

            <p className="mt-4 text-center">
              <button
                type="button"
                onClick={() => { setResetMode(false); setError(''); setMessage(''); }}
                className="text-sm text-[#d4b46a] hover:underline"
              >
                {t("Back to sign in")} </button>
            </p>
          </>
        )}

        <p className="mt-8 text-center text-xs text-slate-500">
          {t("DMEX Investment Portfolio - Secure Management System")} </p>
      </div>
    </main>
  )
}
