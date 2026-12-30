'use client'

import { te, useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import {
  ASSETS,
  availableBalance,
  day,
  loadAllLedgerEntries,
  reservedBalance,
  show,
  usd,
  type LedgerEntry,
  type WithdrawalRequest,
} from '@/lib/dmex'
import { downloadPdf } from '@/lib/pdf'
import { useRoleGuard } from '@/lib/useRoleGuard'

type OperationHistory = {
  id: string
  operation_number: number
  title: string
  operation_type: string
  status: string
  started_at: string | null
  closed_at: string | null
  net_result_usd: number | null
}
type Allocation = {
  id: string
  operation_id: string
  eligible_asset_code: string
  eligible_balance: number
  profit_usd: number
  status: string
}

export default function InvestorPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const { session, loading: authLoading } = useRoleGuard('investor')
  const [entries, setEntries] = useState<LedgerEntry[]>([])
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([])
  const [operations, setOperations] = useState<OperationHistory[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [withdrawType, setWithdrawType] = useState<'profit' | 'capital'>('profit')
  const [withdrawAsset, setWithdrawAsset] = useState("USD")
  const [withdrawAmount, setWithdrawAmount] = useState('')
  const [withdrawNote, setWithdrawNote] = useState('')
  const [withdrawBusy, setWithdrawBusy] = useState(false)
  const [withdrawMessage, setWithdrawMessage] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordMessage, setPasswordMessage] = useState('')
  const [date, setDate] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (userId: string) => {
    setLoading(true)
    try {
      const [ledger, requests, snapshots, alloc] = await Promise.all([
        loadAllLedgerEntries(userId),
        supabase
          .from('withdrawal_requests')
          .select('id, investor_id, withdrawal_type, asset_code, amount, note, status, admin_note, payment_reference, created_at, processed_at, paid_at')
          .eq('investor_id', userId)
          .order('created_at', { ascending: false }),
        supabase.from('operation_balance_snapshots').select('operation_id').eq('investor_id', userId),
        supabase
          .from('profit_allocations')
          .select('id, operation_id, eligible_asset_code, eligible_balance, profit_usd, status')
          .eq('investor_id', userId)
          .order('created_at', { ascending: false }),
      ])
      if (requests.error) throw requests.error
      if (snapshots.error) throw snapshots.error
      if (alloc.error) throw alloc.error

      setEntries(ledger)
      setWithdrawals((requests.data as WithdrawalRequest[]) || [])
      setAllocations((alloc.data as Allocation[]) || [])

      const ids = [...new Set((snapshots.data || []).map((r) => r.operation_id))]
      if (ids.length) {
        const { data } = await supabase
          .from('operations')
          .select('id,operation_number,title,operation_type,status,started_at,closed_at,net_result_usd')
          .in('id', ids)
          .order('created_at', { ascending: false })
        setOperations((data as OperationHistory[]) || [])
      } else {
        setOperations([])
      }
      setDate((current) => current || day(new Date()))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not load your account."))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    if (session) {
      const userId = session.userId
      void Promise.resolve().then(() => load(userId))
    }
  }, [session, load])

  const reserved = (code: string, type: 'capital' | 'profit') =>
    reservedBalance(withdrawals, code, type)

  function ledgerEntryPdf(e: LedgerEntry) {
    void downloadPdf({
      filename: `dmex-transaction-${e.id.slice(0, 8)}.pdf`,
      title: te("Transaction Receipt"),
      subtitle: te("DMEX - Investor ledger entry"),
      meta: [
        [te("Entry ID"), e.id],
        [te("Date"), new Date(e.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })],
      ],
      sections: [
        {
          title: te("Transaction details"),
          columns: ['Field', 'Value'],
          rows: [
            [te("Investor ID"), e.investor_id],
            [te("Entry type"), e.entry_type.replaceAll('_', ' ')],
            [te("Balance category"), e.balance_category],
            [te("Asset"), e.asset_code],
            ['Direction', e.direction],
            [te("Amount"), `${e.direction === 'increase' ? '+' : '-'}${show(Number(e.amount), e.asset_code)} ${e.asset_code}`],
            [te("Reference"), e.reference || '-'],
            [te("Operation ID"), e.operation_id || '-'],
            [te("Description"), e.description || '-'],
          ],
        },
      ],
    })
  }

  function withdrawalPdf(w: WithdrawalRequest) {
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
            [te("Type"), w.withdrawal_type],
            [te("Asset"), w.asset_code],
            [te("Amount"), `${show(Number(w.amount), w.asset_code)} ${w.asset_code}`],
            [te("Note"), w.note || '-'],
            [te("Admin note"), w.admin_note || '-'],
            [te("Payment reference"), w.payment_reference || '-'],
            [te("Paid at"), w.paid_at ? new Date(w.paid_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : '-'],
          ],
        },
      ],
    })
  }

  function saveReport() {
    if (!date || !session) return
    const upTo = entries.filter((e) => day(e.created_at) <= date)
    void downloadPdf({
      filename: `dmex-daily-statement-${date}.pdf`,
      title: te("Daily Account Statement"),
      subtitle: `DMEX - ${session.fullName || session.email} - ${date}`,
      meta: [[te("Statement date"), date], [te("Investor ID"), session.userId]],
      sections: [
        {
          title: te("Balance at end of day"),
          columns: ['Balance', te("Amount"), te("Unit")],
          rows: [
            ...ASSETS.map((a) => [a.name + ' capital', show(availableBalance(upTo, [], a.code, 'capital'), a.code), a.unit]),
            [te("Profit"), usd(availableBalance(upTo, [], te("USD"), 'profit')), te("USD")],
          ],
        },
        {
          title: te("Transactions on this date"),
          columns: [te("Entry type"), te("Asset"), te("Category"), te("Signed amount"), te("Note")],
          rows: upTo
            .filter((e) => day(e.created_at) === date)
            .map((e) => [
              e.entry_type,
              e.asset_code,
              e.balance_category,
              `${e.direction === 'increase' ? '+' : '-'}${show(Number(e.amount), e.asset_code)}`,
              e.description || '',
            ]),
        },
      ],
    })
  }

  async function submitWithdrawal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setWithdrawBusy(true)
    setWithdrawMessage('')
    setError('')
    const amount = Number(withdrawAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setError(t("Please enter an amount greater than 0."))
      setWithdrawBusy(false)
      return
    }
    const code = withdrawType === 'profit' ? "USD" : withdrawAsset
    const { error: rpcError } = await supabase.rpc('submit_withdrawal_request', {
      p_asset_code: code,
      p_amount: amount,
      p_withdrawal_type: withdrawType,
      p_note: withdrawNote.trim() || null,
    })
    setWithdrawBusy(false)
    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setWithdrawMessage(t("Withdrawal request submitted. The amount is reserved while pending or approved."))
    setWithdrawAmount('')
    setWithdrawNote('')
    if (session) await load(session.userId)
  }

  async function cancelWithdrawal(id: string) {
    setError('')
    setWithdrawMessage('')
    const { error: rpcError } = await supabase.rpc('cancel_own_withdrawal_request', { p_request_id: id })
    if (rpcError) setError(rpcError.message)
    else {
      setWithdrawMessage(t("Withdrawal request cancelled and reservation released."))
      if (session) await load(session.userId)
    }
  }

  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    setPasswordMessage('')
    if (!session) return
    if (newPassword !== confirmPassword) {
      setError(t("New passwords do not match."))
      return
    }
    if (newPassword.length < 8) {
      setError(t("New password must be at least 8 characters."))
      return
    }
    if (newPassword === currentPassword) {
      setError(t("New password must be different from your current password."))
      return
    }

    setPasswordBusy(true)
    try {
      // Verify the current password first so an unattended session cannot be
      // used to take over the account. Works for both phone and email accounts.
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: session.email,
        password: currentPassword,
      })
      if (verifyError) {
        setError(t("Current password is incorrect."))
        return
      }
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      })
      if (updateError) {
        setError(updateError.message)
        return
      }
      setPasswordMessage(t("Password changed successfully."))
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not change password."))
    } finally {
      setPasswordBusy(false)
    }
  }

  async function logout() {
    await supabase.auth.signOut()
    router.replace('/')
  }

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">{t("Loading your account...")}</main>
  }

  const profit = availableBalance(entries, withdrawals, "USD", 'profit')

  return (
    <main className="min-h-screen bg-[#071426] px-5 py-6 text-white">
      <div className="mx-auto max-w-2xl">
        <header className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#d4b46a]">{t("DMEX")}</h1>
            <p className="text-slate-300">{session?.fullName}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => router.push('/investor/deposit')}
              className="rounded-lg border border-[#c5a45e]/40 px-4 py-2 text-sm text-[#d4b46a] hover:bg-[#10243b]"
            >
              {t("Deposit")} </button>
            <button onClick={logout} className="rounded-lg border border-slate-600 px-4 py-2 text-sm">
              {t("Sign out")} </button>
          </div>
        </header>

        {error && <p className="mt-8 rounded-lg bg-red-950/60 p-4 text-red-300">{error}</p>}
        {withdrawMessage && <p className="mt-4 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{withdrawMessage}</p>}

        <section className="mt-8 border-y border-[#c5a45e]/40 py-6">
          <h2 className="text-slate-400">{t("Available profit")}</h2>
          <p className="mt-1 text-4xl font-bold tabular-nums text-[#d4b46a]">{usd(profit)} {"USD"}</p>
          {reserved("USD", 'profit') > 0 && (
            <p className="mt-2 text-sm text-slate-400">{usd(reserved("USD", 'profit'))} {t("USD reserved for withdrawal")}</p>
          )}
        </section>

        <h2 className="mt-8 text-lg font-semibold">{t("Your capital")}</h2>
        <ul className="divide-y divide-slate-700">
          {ASSETS.map((a) => {
            const available = availableBalance(entries, withdrawals, a.code, 'capital')
            const held = reserved(a.code, 'capital')
            return (
              <li key={a.code} className="flex items-baseline justify-between py-4">
                <span>{a.name}</span>
                <span className="text-right">
                  <span className="text-xl font-semibold tabular-nums">
                    {show(available, a.code)} {a.unit}
                  </span>
                  {held > 0 && <span className="block text-sm text-slate-400">{show(held, a.code)} {t("reserved")}</span>}
                </span>
              </li>
            )
          })}
        </ul>

        <section className="mt-9">
          <h2 className="text-lg font-semibold">{t("Operation history")}</h2>
          {operations.length ? (
            <ul className="mt-3 divide-y divide-slate-700">
              {operations.map((op) => (
                <li key={op.id} className="py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">#{op.operation_number} - {op.title}</span>
                    <span className="text-sm capitalize text-slate-400">{op.status}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-400">
                    {op.operation_type.replaceAll('_', ' ')}
                    {op.started_at ? ` - Started ${day(op.started_at)}` : ''}
                    {op.net_result_usd != null ? ` - Net ${usd(op.net_result_usd)} USD` : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-400">
              {t("Operations in which your capital was eligible will appear here.")} </p>
          )}
        </section>

        {allocations.length > 0 && (
          <section className="mt-9">
            <h2 className="text-lg font-semibold">{t("Profit / loss allocations")}</h2>
            <ul className="mt-3 divide-y divide-slate-700 text-sm">
              {allocations.slice(0, 20).map((a) => (
                <li key={a.id} className="flex justify-between gap-3 py-2">
                  <span className="capitalize text-slate-400">
                    {a.eligible_balance} {a.eligible_asset_code} {t("eligible ·")} {a.status}
                  </span>
                  <span className={`tabular-nums ${a.profit_usd >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {a.profit_usd >= 0 ? '+' : ''}{usd(a.profit_usd)} {"USD"} </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-9 rounded-xl border border-[#c5a45e]/30 bg-[#10243b] p-5">
          <h2 className="text-lg font-semibold text-[#d4b46a]">{t("Request a withdrawal")}</h2>
          <form onSubmit={submitWithdrawal} className="mt-4 grid gap-3">
            <select
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              value={withdrawType}
              onChange={(e) => {
                setWithdrawType(e.target.value as 'profit' | 'capital')
                if (e.target.value === 'profit') setWithdrawAsset('USD')
              }}
            >
              <option value="profit">{t("Profit withdrawal (USD)")}</option>
              <option value="capital">{t("Capital withdrawal")}</option>
            </select>
            {withdrawType === 'capital' && (
              <select
                className="rounded-lg border border-slate-600 bg-[#071426] p-3"
                value={withdrawAsset}
                onChange={(e) => setWithdrawAsset(e.target.value)}
              >
                {ASSETS.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name} ({a.code})
                  </option>
                ))}
              </select>
            )}
            <input
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              type="number"
              min="0.000001"
              step="any"
              required
              placeholder={t(`Amount (available: ${show(
                availableBalance(entries, withdrawals, withdrawType === 'profit' ? 'USD' : withdrawAsset, withdrawType),
                withdrawType === 'profit' ? 'USD' : withdrawAsset,
              )})`)}
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
            />
            <input
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              placeholder={t("Note (optional)")}
              value={withdrawNote}
              onChange={(e) => setWithdrawNote(e.target.value)}
            />
            <button disabled={withdrawBusy} className="rounded-lg bg-[#d4b46a] p-3 font-semibold text-[#071426] disabled:opacity-50">
              {withdrawBusy ? 'Submitting...' : t("Submit withdrawal request")}
            </button>
          </form>

          <h3 className="mt-6 font-semibold">{t("Withdrawal requests")}</h3>
          {withdrawals.length ? (
            <ul className="mt-2 divide-y divide-slate-700">
              {withdrawals.map((w) => (
                <li key={w.id} className="flex justify-between gap-3 py-3 text-sm">
                  <span>
                    <span className="block capitalize">{w.withdrawal_type} - {w.status}</span>
                    <span className="text-slate-400">{day(w.created_at)}</span>
                    {w.admin_note && <span className="block text-xs text-slate-500">{w.admin_note}</span>}
                    {w.payment_reference && <span className="block text-xs text-slate-500">{t("Ref:")} {w.payment_reference}</span>}
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="tabular-nums">{show(Number(w.amount), w.asset_code)} {w.asset_code}</span>
                    <div className="flex gap-2">
                      {(w.status === 'pending' || w.status === 'approved') && (
                        <button onClick={() => cancelWithdrawal(w.id)} className="text-xs text-amber-300 underline">
                          {t("Cancel")} </button>
                      )}
                      <button onClick={() => withdrawalPdf(w)} className="text-xs text-[#d4b46a] underline">
                        {t("PDF")} </button>
                    </div>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-400">{t("No withdrawal requests.")}</p>
          )}
        </section>

        <h2 className="mt-8 text-lg font-semibold">{t("Daily PDF statement")}</h2>
        <div className="mt-3 flex gap-3">
          <input
            type="date"
            aria-label={t("Statement date")}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-600 bg-[#10243b] p-3 [color-scheme:dark]"
          />
          <button onClick={saveReport} className="rounded-lg bg-[#c5a45e] px-5 font-semibold text-[#071426]">
            {t("Download PDF")} </button>
        </div>

        <section className="mt-9 rounded-xl border border-[#c5a45e]/30 bg-[#10243b] p-5">
          <h2 className="text-lg font-semibold text-[#d4b46a]">{t("Change password")}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {t("Works for both phone and email accounts. No email or SMS required.")}
          </p>
          {passwordMessage && (
            <p className="mt-3 rounded-lg bg-emerald-950/50 p-3 text-sm text-emerald-300">
              {passwordMessage}
            </p>
          )}
          <form onSubmit={changePassword} className="mt-4 grid gap-3">
            <input
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              type="password"
              autoComplete="current-password"
              required
              placeholder={t("Current password")}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <input
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              placeholder={t("New password (at least 8 characters)")}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <input
              className="rounded-lg border border-slate-600 bg-[#071426] p-3"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              placeholder={t("Confirm new password")}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <button
              disabled={passwordBusy}
              className="rounded-lg bg-[#d4b46a] p-3 font-semibold text-[#071426] disabled:opacity-50"
            >
              {passwordBusy ? t("Updating...") : t("Change password")}
            </button>
          </form>
        </section>

        <h2 className="mt-8 text-lg font-semibold">{t("History")}</h2>
        {entries.length === 0 ? (
          <p className="mt-3 text-slate-400">
            {t("No transactions yet. Your deposits will appear here once the administrator approves them.")} </p>
        ) : (
          <ul className="divide-y divide-slate-700">
            {entries.slice(0, 50).map((e) => (
              <li key={e.id} className="flex justify-between gap-4 py-3">
                <span>
                  <span className="block capitalize">{e.entry_type.replaceAll('_', ' ')}</span>
                  <span className="text-sm text-slate-400">
                    {day(e.created_at)}{e.description ? ` - ${e.description}` : ''}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className={`tabular-nums ${e.direction === 'increase' ? 'text-green-400' : 'text-red-400'}`}>
                    {e.direction === 'increase' ? '+' : '-'}
                    {show(Number(e.amount), e.asset_code)} {e.asset_code}
                  </span>
                  <button onClick={() => ledgerEntryPdf(e)} className="text-xs text-[#d4b46a] underline">
                    {t("PDF")} </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  )
}
