'use client'

import { useLanguage } from '@/lib/i18n'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { ErrorBanner } from '@/components/ui/Banner'

export default function ConfirmInvitationPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    async function verifyInvitation() {
      const url = new URL(window.location.href)
      const tokenHash = url.searchParams.get('token_hash')
      const type = url.searchParams.get('type')
      const hashParams = new URLSearchParams(url.hash.substring(1))

      if (tokenHash && type === 'invite') {
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'invite',
        })

        if (error) {
          setError(error.message)
          return
        }
      } else {
        const accessToken = hashParams.get('access_token')
        const refreshToken = hashParams.get('refresh_token')

        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          })

          if (error) {
            setError(error.message)
            return
          }
        }
      }

      const { data: { session } } = await supabase.auth.getSession()

      if (!session) {
        setError(t("Invitation link is invalid or expired. Please request a new invitation."))
        return
      }

      setReady(true)
    }

    verifyInvitation()
  }, [t])

  async function setNewPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')

    if (password.length < 8) {
      setError(t("Password must be at least 8 characters."))
      return
    }

    if (password !== confirmPassword) {
      setError(t("Passwords do not match."))
      return
    }

    setLoading(true)

    const { error } = await supabase.auth.updateUser({ password })

    if (error) {
      setError(error.message)
      setLoading(false)
      return
    }

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single()

      router.replace(profile?.role === 'admin' ? '/admin' : '/investor')
    } else {
      router.replace('/investor')
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-navy p-6 text-white">
      <section className="w-full max-w-md rounded-2xl border border-brand-gold-dark/30 bg-brand-surface p-8">
        <h1 className="text-3xl font-bold text-brand-gold">{t("DMEX")}</h1>
        <h2 className="mt-6 text-xl font-semibold">{t("Create Your Password")}</h2>
        <p className="mt-2 text-sm text-slate-400">
          {t("Set a secure password to access your investor account.")} </p>

        {!ready && !error && (
          <p className="mt-6 text-slate-300">{t("Verifying your invitation...")}</p>
        )}

        {ready && (
          <form onSubmit={setNewPassword} className="mt-6 space-y-4">
            <Input
              type="password"
              placeholder={t("New password (minimum 8 characters)")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />

            <Input
              type="password"
              placeholder={t("Confirm new password")}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />

            <Button type="submit" loading={loading} className="w-full">
              {t("Set Password")}
            </Button>
          </form>
        )}

        {error && (
          <div className="mt-5">
            <ErrorBanner>{error}</ErrorBanner>
          </div>
        )}
      </section>
    </main>
  )
}
