'use client'

import { useLanguage } from '@/lib/i18n'
import { resolveLoginIdentifier } from '@/lib/iraqiPhone'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/Button'
import { Input, Label } from '@/components/ui/Input'
import { ErrorBanner, SuccessBanner } from '@/components/ui/Banner'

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
    <main className="flex min-h-screen items-center justify-center bg-brand-navy px-5 py-10 text-white">
      <div className="w-full max-w-md rounded-2xl border border-brand-gold-dark/30 bg-brand-surface p-8 shadow-2xl">
        <div className="mb-8 text-center">
          <div className="mb-3 text-3xl font-bold tracking-widest text-brand-gold">
            {t("DMEX")} </div>
          <h1 className="text-2xl font-semibold">{t("Investment Portfolio")}</h1>
          <p className="mt-2 text-sm text-slate-400">
            {t("Secure account access")} </p>
        </div>

        {!resetMode ? (
          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <Label>{t("Email or Iraqi Phone")}</Label>
              <Input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t("7504551368 or +9647504551368 / Email")}
              />
              <p className="mt-2 text-xs text-slate-500">
                {t("Iraqi phone formats: 7504551368 or +9647504551368")}
              </p>
            </div>

            <div>
              <Label>{t("Password")}</Label>
              <Input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("Enter your password")}
              />
            </div>

            {error && <ErrorBanner>{error}</ErrorBanner>}

            <Button type="submit" loading={loading} className="w-full">
              {t("Sign In")}
            </Button>

            <p className="mt-4 text-center">
              <button
                type="button"
                onClick={() => { setResetMode(true); setError(''); setMessage(''); }}
                className="text-sm text-brand-gold hover:underline"
              >
                {t("Forgot your password?")} </button>
            </p>
          </form>
        ) : (
          <>
            <form onSubmit={sendResetLink} className="space-y-5">
              <div>
                <Label>{t("Email or Iraqi Phone")}</Label>
                <Input
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t("Enter your email for password reset")}
                />
              </div>

              {error && <ErrorBanner>{error}</ErrorBanner>}
              {message && <SuccessBanner>{message}</SuccessBanner>}

              <Button type="submit" loading={loading} className="w-full">
                {t("Send Reset Link")}
              </Button>
            </form>

            <p className="mt-4 text-center">
              <button
                type="button"
                onClick={() => { setResetMode(false); setError(''); setMessage(''); }}
                className="text-sm text-brand-gold hover:underline"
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
