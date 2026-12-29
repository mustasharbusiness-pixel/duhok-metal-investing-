'use client'

import { te, useLanguage } from '@/lib/i18n'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, show } from '@/lib/dmex'
import { downloadPdf } from '@/lib/pdf'

type Deposit = {
  id: string
  investor_id: string
  asset_code: string
  amount: number
  reference: string
  status: string
  admin_note: string | null
  created_at: string
  processed_at: string | null
  profiles?: { full_name: string | null }[] | null
}

const statuses = ['pending', 'approved', 'rejected'] as const

export default function AdminDepositsPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const [deposits, setDeposits] = useState<Deposit[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState('all')

  useEffect(() => {
    let active = true

    async function load() {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!active) return
      if (!user) {
        router.replace('/')
        return
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('role, is_active')
        .eq('id', user.id)
        .single()

      if (!active) return
      if (profile?.role !== 'admin' || profile?.is_active !== true) {
        router.replace('/')
        return
      }

      const { data, error: queryError } = await supabase
        .from('deposit_requests')
        .select('id, investor_id, asset_code, amount, reference, status, admin_note, created_at, processed_at, profiles!deposit_requests_investor_id_fkey(full_name)')
        .order('created_at', { ascending: false })

      if (!active) return
      if (queryError) {
        setError(queryError.message)
      } else {
        setDeposits((data as Deposit[]) || [])
        setError('')
      }
      setLoading(false)
    }

    void load()

    return () => {
      active = false
    }
  }, [router])

  async function updateStatus(id: string, status: string, note: string) {
    setBusy(true)
    setError('')
    setMessage('')

    if (status === 'approved') {
      const { error: rpcError } = await supabase.rpc('approve_deposit_request', {
        p_deposit_id: id,
      })
      if (rpcError) {
        setError(rpcError.message)
        setBusy(false)
        return
      }
      setMessage(t("Deposit approved and credited to investor ledger."))
    } else if (status === 'rejected') {
      const { error: rpcError } = await supabase.rpc('reject_deposit_request', {
        p_deposit_id: id,
        p_admin_note: note || null,
      })
      if (rpcError) {
        setError(rpcError.message)
        setBusy(false)
        return
      }
      setMessage(t("Deposit rejected."))
    }

    const { data, error: queryError } = await supabase
      .from('deposit_requests')
      .select('id, investor_id, asset_code, amount, reference, status, admin_note, created_at, processed_at, profiles!deposit_requests_investor_id_fkey(full_name)')
      .order('created_at', { ascending: false })
    if (!queryError) {
      setDeposits((data as Deposit[]) || [])
    } else {
      setError(queryError.message)
    }
    setBusy(false)
  }

  function depositPdf(d: Deposit) {
    void downloadPdf({
      filename: `dmex-deposit-${d.id.slice(0, 8)}.pdf`,
      title: te("Deposit Request Receipt"),
      subtitle: te("DMEX - Investor capital deposit"),
      meta: [
        [te("Request ID"), d.id],
        [te("Date"), new Date(d.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })],
        [te("Status"), d.status],
      ],
      sections: [
        {
          title: te("Deposit details"),
          columns: ['Field', 'Value'],
          rows: [
            [te("Investor"), d.profiles?.[0]?.full_name || d.investor_id],
            [te("Asset"), d.asset_code],
            [te("Amount"), `${show(Number(d.amount), d.asset_code)} ${d.asset_code}`],
            [te("Reference"), d.reference],
            [te("Admin note"), d.admin_note || '-'],
            [te("Processed at"), d.processed_at ? new Date(d.processed_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : '-'],
          ],
        },
      ],
    })
  }

  function exportPdf() {
    void downloadPdf({
      filename: `dmex-deposits-${day(new Date())}.pdf`,
      title: te("Deposit Requests Report"),
      subtitle: `DMEX - ${visible.length} request(s)`,
      sections: [
        {
          columns: [te("Date"), te("Investor"), te("Asset"), te("Amount"), te("Reference"), te("Status"), te("Admin note")],
          rows: visible.map((d) => [
            day(d.created_at),
            d.profiles?.[0]?.full_name || d.investor_id,
            d.asset_code,
            show(Number(d.amount), d.asset_code),
            d.reference,
            d.status,
            d.admin_note || '',
          ]),
        },
      ],
    })
  }

  const visible = filter === 'all' ? deposits : deposits.filter((d) => d.status === filter)

  if (loading) {
    return (
      <main className="min-h-screen bg-[#071426] p-10 text-white">
        {t("Loading deposit requests...")} </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#071426] p-6 text-white md:p-10">
      <button onClick={() => router.push('/admin')} className="mb-8 text-sm text-[#d4b46a]">
        {t("<- Back to Dashboard")} </button>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#d4b46a]">{t("Deposit Requests")}</h1>
          <p className="mt-2 text-slate-400">{t("Review and approve investor deposit requests.")}</p>
        </div>
        <button
          onClick={exportPdf}
          className="rounded-lg border border-[#c5a45e]/40 px-4 py-2 text-sm text-[#d4b46a]"
        >
          {t("Export PDF")} </button>
      </div>

      {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
      {message && <p className="mt-5 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{message}</p>}

      <div className="mt-6 flex flex-wrap gap-2">
        {['all', ...statuses].map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={`rounded-lg border px-4 py-2 text-sm capitalize ${
              filter === s ? 'border-[#d4b46a] bg-[#d4b46a] text-[#071426]' : 'border-slate-600 text-slate-300'
            }`}
          >
            {t(s)}
          </button>
        ))}
      </div>

      <div className="mt-6 overflow-x-auto rounded-xl border border-slate-700">
        {visible.length === 0 ? (
          <p className="p-6 text-slate-400">{t("No deposit requests found.")}</p>
        ) : (
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-[#10243b] text-[#d4b46a]">
              <tr>
                <th className="p-4">{t("Date")}</th>
                <th className="p-4">{t("Investor")}</th>
                <th className="p-4">{t("Asset")}</th>
                <th className="p-4">{t("Amount")}</th>
                <th className="p-4">{t("Reference")}</th>
                <th className="p-4">{t("Status")}</th>
                <th className="p-4">{t("Action")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((d) => (
                <tr key={d.id} className="border-t border-slate-700">
                  <td className="p-4 text-slate-300">{new Date(d.created_at).toLocaleDateString()}</td>
                  <td className="p-4">{d.profiles?.[0]?.full_name || d.investor_id}</td>
                  <td className="p-4">{d.asset_code}</td>
                  <td className="p-4 tabular-nums">{Number(d.amount).toLocaleString()}</td>
                  <td className="p-4 text-slate-300">{d.reference}</td>
                  <td className="p-4 capitalize">{d.status}</td>
                  <td className="p-4">
                    {d.status === 'pending' && (
                      <div className="flex flex-col gap-2">
                        <button
                          disabled={busy}
                          onClick={() => updateStatus(d.id, 'approved', '')}
                          className="rounded-lg bg-[#d4b46a] px-4 py-2 font-semibold text-[#071426] text-xs disabled:opacity-50"
                        >
                          {t("Approve")} </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            const note = window.prompt('Rejection reason:')
                            if (note !== null) {
                              void updateStatus(d.id, 'rejected', note)
                            }
                          }}
                          className="rounded-lg border border-red-500/40 px-4 py-2 text-red-400 text-xs disabled:opacity-50"
                        >
                          {t("Reject")} </button>
                      </div>
                    )}
                    {d.status !== 'pending' && <span className="text-slate-400">{d.processed_at ? new Date(d.processed_at).toLocaleDateString() : '-'}</span>}
                    <button
                      onClick={() => depositPdf(d)}
                      className="mt-2 block rounded border border-[#c5a45e]/40 px-3 py-1 text-xs text-[#d4b46a]"
                    >
                      {t("PDF")} </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        {t("Approving a deposit credits the investor's capital ledger for the requested asset and amount.")} </p>
    </main>
  )
}
