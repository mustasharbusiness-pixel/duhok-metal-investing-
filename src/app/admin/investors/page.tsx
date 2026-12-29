'use client'

import { useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

type Investor = {
  id: string
  full_name: string | null
  role: string
  is_active: boolean
  created_at: string
}

export default function InvestorsPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [investors, setInvestors] = useState<Investor[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')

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

    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, is_active, created_at')
      .eq('role', 'investor')
      .order('created_at', { ascending: false })

    if (error) {
      setError(error.message)
    } else {
      setInvestors(data || [])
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
        body: JSON.stringify({
          full_name: fullName,
          email,
        }),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || t("Invitation failed."))
      }

      setMessage(t("Invitation sent successfully."))
      setFullName('')
      setEmail('')
      await loadInvestors()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Something went wrong."))
    } finally {
      setSending(false)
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

        <form onSubmit={sendInvitation} className="mt-5 grid gap-4 md:grid-cols-2">
          <input
            type="text"
            placeholder={t("Full Name")}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
            className="rounded-lg border border-slate-600 bg-[#071426] p-3 text-white"
          />

          <input
            type="email"
            placeholder={t("Email Address")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="rounded-lg border border-slate-600 bg-[#071426] p-3 text-white"
          />

          <button
            type="submit"
            disabled={sending}
            className="rounded-lg bg-[#d4b46a] px-5 py-3 font-semibold text-[#071426] disabled:opacity-50 md:col-span-2"
          >
            {sending ? t("Sending Invitation...") : t("Send Invitation")}
          </button>
        </form>

        {message && (
          <p className="mt-4 text-green-400">{message}</p>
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
          <table className="w-full min-w-[650px] text-left text-sm">
            <thead className="bg-[#10243b] text-[#d4b46a]">
              <tr>
                <th className="p-4">{t("Investor")}</th>
                <th className="p-4">{t("Role")}</th>
                <th className="p-4">{t("Status")}</th>
                <th className="p-4">{t("Created")}</th>
                <th className="p-4">{t("Details")}</th>
              </tr>
            </thead>
            <tbody>
              {investors.map((investor) => (
                <tr key={investor.id} className="border-t border-slate-700">
                  <td className="p-4">{investor.full_name || 'Unnamed'}</td>
                  <td className="p-4">{investor.role}</td>
                  <td className="p-4">
                    {investor.is_active ? t('Active') : t('Inactive')}
                  </td>
                  <td className="p-4">
                    {new Date(investor.created_at).toLocaleDateString()}
                  </td>
                  <td className="p-4">
                    <button
                      onClick={() => router.push(`/admin/investors/${investor.id}`)}
                      className="rounded-lg bg-[#d4b46a] px-4 py-2 font-semibold text-[#071426]"
                    >
                      {t("View Profile")} </button>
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
