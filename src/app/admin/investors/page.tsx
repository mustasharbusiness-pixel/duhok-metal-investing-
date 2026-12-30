'use client'

import { useLanguage } from '@/lib/i18n'
import { authEmailToPhone } from '@/lib/iraqiPhone'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

type Investor = {
  id: string
  email: string | null
  phone: string | null
  full_name: string | null
  role: string
  is_active: boolean
  created_at: string
}

type Credential = {
  account: string
  password: string
}

export default function InvestorsPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [investors, setInvestors] = useState<Investor[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [fullName, setFullName] = useState('')
  const [mode, setMode] = useState<'phone' | 'email'>('phone')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [resettingId, setResettingId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [credential, setCredential] = useState<Credential | null>(null)

  const loadInvestors = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      router.replace('/')
      return
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single()

    if (profileError || profile?.role !== 'admin' || profile?.is_active !== true) {
      router.replace('/')
      return
    }

    // Phone accounts use a deterministic auth email, so the phone number is
    // recovered from email without requiring profiles.phone in the live schema.
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, is_active, created_at, email')
      .eq('role', 'investor')
      .order('created_at', { ascending: false })

    if (error) {
      setError(error.message)
    } else {
      setInvestors(
        (data || []).map((row) => ({
          id: row.id,
          email: row.email,
          phone: authEmailToPhone(row.email),
          full_name: row.full_name,
          role: row.role,
          is_active: row.is_active,
          created_at: row.created_at,
        }))
      )
      setError('')
    }

    setLoading(false)
  }, [router])

  useEffect(() => {
    let active = true

    async function init() {
      if (!active) return
      await loadInvestors()
    }

    void init()

    return () => {
      active = false
    }
  }, [router, loadInvestors])

  async function sendInvitation(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSending(true)
    setError('')
    setMessage('')
    setCredential(null)

    try {
      const { data: { session }, error: sessionError } =
        await supabase.auth.getSession()

      if (sessionError || !session) {
        throw new Error(t("Your session has expired. Please sign in again."))
      }

      const response = await fetch('/api/admin/invite-investor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(
          mode === 'phone'
            ? { full_name: fullName, phone }
            : { full_name: fullName, email }
        ),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || t("Invitation failed."))
      }

      if (result.temp_password) {
        setMessage(
          t("Phone account created. Share the credentials below with the investor (shown only once).")
        )
        setCredential({
          account: result.phone,
          password: result.temp_password,
        })
      } else {
        setMessage(t("Invitation sent successfully."))
      }

      setFullName('')
      setPhone('')
      setEmail('')
      await loadInvestors()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong."))
    } finally {
      setSending(false)
    }
  }

  async function resetPassword(investor: Investor) {
    setResettingId(investor.id)
    setError('')
    setMessage('')
    setCredential(null)

    try {
      const { data: { session }, error: sessionError } =
        await supabase.auth.getSession()

      if (sessionError || !session) {
        throw new Error(t("Your session has expired. Please sign in again."))
      }

      const response = await fetch('/api/admin/investor-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ user_id: investor.id }),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || t("Could not reset password."))
      }

      setMessage(
        t("New temporary password generated (shown only once).")
      )
      setCredential({
        account: result.phone ?? investor.phone ?? investor.email ?? '',
        password: result.temp_password,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong."))
    } finally {
      setResettingId(null)
    }
  }

  return (
    <main className="min-h-screen bg-[#071426] p-6 text-white md:p-10">
      <button
        onClick={() => router.push('/admin')}
        className="mb-8 text-sm text-[#d4b46a]"
      >
        {t("<- Back to Dashboard")} </button>

      <h1 className="text-3xl font-bold text-[#d4b46a]">
        {t("Investors Management")} </h1>

      <p className="mt-2 text-slate-400">
        {t("Manage investor accounts and invitations.")} </p>

      <section className="mt-8 rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-6">
        <h2 className="text-xl font-semibold text-[#d4b46a]">
          {t("Add New Investor")} </h2>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => { setMode('phone'); setError(''); setMessage(''); setCredential(null); }}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              mode === 'phone'
                ? 'bg-[#d4b46a] text-[#071426]'
                : 'border border-slate-600 text-slate-300'
            }`}
          >
            {t("Phone Account")}
          </button>
          <button
            type="button"
            onClick={() => { setMode('email'); setError(''); setMessage(''); setCredential(null); }}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              mode === 'email'
                ? 'bg-[#d4b46a] text-[#071426]'
                : 'border border-slate-600 text-slate-300'
            }`}
          >
            {t("Email Invitation")}
          </button>
        </div>

        <form onSubmit={sendInvitation} className="mt-5 grid gap-4 md:grid-cols-2">
          <input
            type="text"
            placeholder={t("Full Name")}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
            className="rounded-lg border border-slate-600 bg-[#071426] p-3 text-white"
          />

          {mode === 'phone' ? (
            <div>
              <input
                type="text"
                placeholder={t("Iraqi Phone (7504551368 or +9647504551368)")}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-600 bg-[#071426] p-3 text-white"
              />
              <p className="mt-2 text-xs text-slate-500">
                {t("Accepted formats: 7504551368 or +9647504551368")}
              </p>
            </div>
          ) : (
            <input
              type="email"
              placeholder={t("Email Address")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="rounded-lg border border-slate-600 bg-[#071426] p-3 text-white"
            />
          )}

          <button
            type="submit"
            disabled={sending}
            className="rounded-lg bg-[#d4b46a] px-5 py-3 font-semibold text-[#071426] disabled:opacity-50 md:col-span-2"
          >
            {sending
              ? mode === 'phone'
                ? t("Creating Account...")
                : t("Sending Invitation...")
              : mode === 'phone'
                ? t("Create Phone Account")
                : t("Send Invitation")}
          </button>
        </form>

        {message && (
          <p className="mt-4 text-green-400">{message}</p>
        )}

        {credential && (
          <div className="mt-4 rounded-lg border border-[#d4b46a]/40 bg-[#071426] p-4 text-sm">
            <p className="text-[#d4b46a]">{t("Investor Login Credentials")}</p>
            <p className="mt-2">
              <span className="text-slate-400">{t("Phone / Email")}: </span>
              <span dir="ltr" className="font-mono text-white">{credential.account}</span>
            </p>
            <p className="mt-1">
              <span className="text-slate-400">{t("Temporary Password")}: </span>
              <span dir="ltr" className="font-mono text-white">{credential.password}</span>
            </p>
          </div>
        )}

        {error && (
          <p className="mt-4 text-red-400">{error}</p>
        )}
      </section>

      <section className="mt-8 rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-5">
        <div className="flex justify-between">
          <span className="text-slate-300">{t("Total Investors")}</span>
          <span className="text-2xl font-bold text-[#d4b46a]">
            {investors.length}
          </span>
        </div>
      </section>

      <div className="mt-8 overflow-x-auto rounded-xl border border-slate-700">
        {loading ? (
          <p className="p-6 text-slate-400">{t("Loading investors...")}</p>
        ) : error && investors.length === 0 ? (
          <p className="p-6 text-red-400">{error}</p>
        ) : (
          <table className="w-full min-w-[750px] text-left text-sm">
            <thead className="bg-[#10243b] text-[#d4b46a]">
              <tr>
                <th className="p-4">{t("Investor")}</th>
                <th className="p-4">{t("Phone / Email")}</th>
                <th className="p-4">{t("Role")}</th>
                <th className="p-4">{t("Status")}</th>
                <th className="p-4">{t("Created")}</th>
                <th className="p-4">{t("Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {investors.map((investor) => (
                <tr key={investor.id} className="border-t border-slate-700">
                  <td className="p-4">{investor.full_name || 'Unnamed'}</td>
                  <td className="p-4 font-mono" dir="ltr">
                    {investor.phone ?? investor.email ?? '—'}
                  </td>
                  <td className="p-4">{investor.role}</td>
                  <td className="p-4">
                    {investor.is_active ? t('Active') : t('Inactive')}
                  </td>
                  <td className="p-4">
                    {new Date(investor.created_at).toLocaleDateString()}
                  </td>
                  <td className="p-4">
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => router.push(`/admin/investors/${investor.id}`)}
                        className="rounded-lg bg-[#d4b46a] px-4 py-2 font-semibold text-[#071426]"
                      >
                        {t("View Profile")} </button>
                      <button
                        onClick={() => void resetPassword(investor)}
                        disabled={resettingId === investor.id}
                        className="rounded-lg border border-slate-600 px-4 py-2 text-slate-200 disabled:opacity-50"
                      >
                        {resettingId === investor.id
                          ? t("Resetting...")
                          : t("Reset Password")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  )
}
