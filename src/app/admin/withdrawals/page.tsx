'use client'

import { te, useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, show, type WithdrawalRequest } from '@/lib/dmex'
import { downloadPdf } from '@/lib/pdf'
import { useRoleGuard } from '@/lib/useRoleGuard'

type Row = WithdrawalRequest & { investor_name?: string | null; investor_email?: string | null }

const statuses = ['pending', 'approved', 'rejected', 'paid', 'cancelled'] as const
const panel = 'rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-5'
const field = 'w-full rounded-lg border border-slate-600 bg-[#071426] p-3 text-white'
const btn = 'rounded-lg bg-[#d4b46a] px-4 py-3 font-semibold text-[#071426] disabled:opacity-50'

export default function AdminWithdrawalsPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const { session, loading: authLoading } = useRoleGuard('admin')
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState('all')
  const [action, setAction] = useState<{ row: Row; decision: 'approve' | 'reject' | 'pay' | 'cancel' } | null>(null)
  const [adminNote, setAdminNote] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [paidConfirmed, setPaidConfirmed] = useState(false)

  const loadRows = useCallback(async () => {
    if (!session) return
    const { data, error: queryError } = await supabase
      .from('withdrawal_requests')
      .select(
        'id, investor_id, withdrawal_type, asset_code, amount, note, status, admin_note, payment_reference, created_at, processed_at, paid_at, profiles!withdrawal_requests_investor_id_fkey(full_name, email)',
      )
      .order('created_at', { ascending: false })
    if (queryError) {
      setError(queryError.message)
    } else {
      const mapped = ((data || []) as (WithdrawalRequest & {
        profiles?: { full_name: string | null; email: string | null }[] | null
      })[]).map((r) => ({
        ...r,
        investor_name: r.profiles?.[0]?.full_name || null,
        investor_email: r.profiles?.[0]?.email || null,
      }))
      setRows(mapped)
      setError('')
    }
    setLoading(false)
  }, [session])

  useEffect(() => {
    if (!authLoading && session) void Promise.resolve().then(() => loadRows())
  }, [authLoading, session, loadRows])

  function openAction(row: Row, decision: 'approve' | 'reject' | 'pay' | 'cancel') {
    setAction({ row, decision })
    setAdminNote(row.admin_note || '')
    setPaymentReference('')
    setPaidConfirmed(false)
    setError('')
    setMessage('')
  }

  async function submitAction() {
    if (!action) return
    setBusy(true)
    setError('')
    setMessage('')
    const { row, decision } = action
    const { error: rpcError } = await supabase.rpc('review_withdrawal_request', {
      p_request_id: row.id,
      p_decision: decision,
      p_admin_note: adminNote.trim() || null,
      p_payment_reference: decision === 'pay' ? paymentReference.trim() : null,
    })
    setBusy(false)
    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setAction(null)
    setMessage(
      decision === 'pay'
        ? t("Payment confirmed and investor ledger debited once.")
        : `Request ${decision}d.`,
    )
    await loadRows()
  }

  function withdrawalPdf(w: Row) {
    void downloadPdf({
      filename: `dmex-withdrawal-${w.id.slice(0, 8)}.pdf`,
      title: te("Withdrawal Request Receipt"),
      subtitle: te("DMEX - Investor withdrawal"),
      meta: [
        [te("Request ID"), w.id],
        [te("Date"), new Date(w.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })],
        [te("Status"), w.status],
      ],
      sections: [
        {
          title: te("Withdrawal details"),
          columns: ['Field', 'Value'],
          rows: [
            [te("Investor"), w.investor_name || w.investor_email || w.investor_id],
            [te("Type"), w.withdrawal_type],
            [te("Asset"), w.asset_code],
            [te("Amount"), `${show(Number(w.amount), w.asset_code)} ${w.asset_code}`],
            [te("Investor note"), w.note || '-'],
            [te("Admin note"), w.admin_note || '-'],
            [te("Payment reference"), w.payment_reference || '-'],
            [te("Processed at"), w.processed_at ? new Date(w.processed_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : '-'],
            [te("Paid at"), w.paid_at ? new Date(w.paid_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : '-'],
          ],
        },
      ],
    })
  }

  function exportPdf() {
    void downloadPdf({
      filename: `dmex-withdrawals-${day(new Date())}.pdf`,
      title: te("Withdrawal Requests Report"),
      subtitle: `DMEX - ${visible.length} request(s)`,
      sections: [
        {
          columns: [te("Date"), te("Investor"), te("Type"), te("Asset"), te("Amount"), te("Status"), te("Note"), te("Payment ref")],
          rows: visible.map((r) => [
            day(r.created_at),
            r.investor_name || r.investor_email || r.investor_id,
            r.withdrawal_type,
            r.asset_code,
            show(Number(r.amount), r.asset_code),
            r.status,
            r.note || r.admin_note || '',
            r.payment_reference || '',
          ]),
        },
      ],
    })
  }

  const visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter)
  const pendingCount = rows.filter((r) => r.status === 'pending').length
  const approvedCount = rows.filter((r) => r.status === 'approved').length

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">{t("Loading withdrawal requests...")}</main>
  }

  return (
    <main className="min-h-screen bg-[#071426] p-6 text-white md:p-10">
      <button onClick={() => router.push('/admin')} className="mb-8 text-sm text-[#d4b46a]">
        {t("<- Back to Dashboard")} </button>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#d4b46a]">{t("Withdrawal Requests")}</h1>
          <p className="mt-2 text-slate-400">
            {pendingCount} {t("pending review ·")} {approvedCount} {t("approved awaiting payment")} </p>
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
          <p className="p-6 text-slate-400">{t("No withdrawal requests found.")}</p>
        ) : (
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-[#10243b] text-[#d4b46a]">
              <tr>
                <th className="p-4">{t("Date")}</th>
                <th className="p-4">{t("Investor")}</th>
                <th className="p-4">{t("Type")}</th>
                <th className="p-4">{t("Amount")}</th>
                <th className="p-4">{t("Status")}</th>
                <th className="p-4">{t("Note")}</th>
                <th className="p-4">{t("Payment ref")}</th>
                <th className="p-4">{t("Review")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((w) => (
                <tr key={w.id} className="border-t border-slate-700">
                  <td className="p-4 text-slate-300">{day(w.created_at)}</td>
                  <td className="p-4">{w.investor_name || w.investor_email || w.investor_id}</td>
                  <td className="p-4 capitalize">{w.withdrawal_type}</td>
                  <td className="p-4 tabular-nums">
                    {show(Number(w.amount), w.asset_code)} {w.asset_code}
                  </td>
                  <td className="p-4 capitalize">{w.status}</td>
                  <td className="p-4 text-slate-400">{w.note || w.admin_note || '-'}</td>
                  <td className="p-4 text-slate-400">{w.payment_reference || '-'}</td>
                  <td className="p-4">
                    <div className="flex flex-wrap gap-2">
                      {w.status === 'pending' && (
                        <>
                          <button onClick={() => openAction(w, 'approve')} className="rounded-lg bg-[#d4b46a] px-3 py-1.5 text-xs font-semibold text-[#071426]">
                            {t("Approve")} </button>
                          <button onClick={() => openAction(w, 'reject')} className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-400">
                            {t("Reject")} </button>
                          <button onClick={() => openAction(w, 'cancel')} className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-300">
                            {t("Cancel")} </button>
                        </>
                      )}
                      {w.status === 'approved' && (
                        <>
                          <button onClick={() => openAction(w, 'pay')} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">
                            {t("Confirm payment")} </button>
                          <button onClick={() => openAction(w, 'cancel')} className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-300">
                            {t("Cancel")} </button>
                        </>
                      )}
                      {['paid', 'rejected', 'cancelled'].includes(w.status) && (
                        <span className="text-xs text-slate-500">{t("Final")}</span>
                      )}
                      <button
                        onClick={() => withdrawalPdf(w)}
                        className="rounded border border-[#c5a45e]/40 px-3 py-1.5 text-xs text-[#d4b46a]"
                      >
                        {t("PDF")} </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        {t("Requested amounts are reserved while pending or approved. The investor ledger is debited exactly once when payment is confirmed with a payment reference.")} </p>

      {action && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className={`${panel} w-full max-w-lg`}>
            <h2 className="text-xl font-semibold text-[#d4b46a]">
              {action.decision === 'pay' ? t("Confirm withdrawal payment") : t(`${action.decision} withdrawal request`)}
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              {action.row.investor_name || action.row.investor_email || action.row.investor_id} &middot;{' '}
              {show(Number(action.row.amount), action.row.asset_code)} {action.row.asset_code} ({action.row.withdrawal_type})
            </p>

            <div className="mt-5 grid gap-4">
              <label className="block text-sm text-slate-300">
                {t("Admin note (optional)")} <textarea className={`${field} mt-2`} rows={2} value={adminNote} onChange={(e) => setAdminNote(e.target.value)} />
              </label>

              {action.decision === 'pay' && (
                <>
                  <label className="block text-sm text-slate-300">
                    {t("Payment reference / transfer ID (required)")} <input className={`${field} mt-2`} value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} />
                  </label>
                  <label className="flex items-start gap-3 text-sm text-slate-300">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={paidConfirmed}
                      onChange={(e) => setPaidConfirmed(e.target.checked)}
                    />
                    <span>{t("I have verified that the funds were sent and want to debit the investor ledger once.")}</span>
                  </label>
                </>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button onClick={() => setAction(null)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm">
                {t("Back")} </button>
              <button
                onClick={submitAction}
                disabled={busy || (action.decision === 'pay' && (!paidConfirmed || !paymentReference.trim()))}
                className={btn}
              >
                {busy ? 'Working...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
