'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { ASSETS, day, show, usd, type LedgerEntry } from '@/lib/dmex'
import { downloadPdf } from '@/lib/pdf'
import { useRoleGuard } from '@/lib/useRoleGuard'

type FundEntry = {
  id: string
  asset_code: string
  amount: number
  direction: 'increase' | 'decrease'
  movement_type: string
  description: string | null
  reference: string | null
  created_at: string
  profiles?: { full_name: string | null }[] | null
}

const movements = [
  'custody_receipt', 'custody_release', 'vault_transfer',
  'settlement_in', 'settlement_out', 'reconciliation_entry',
] as const
const decreases = new Set(['custody_release', 'settlement_out'])
const panel = 'rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-5'
const field = 'w-full rounded-lg border border-slate-600 bg-[#071426] p-2.5 text-sm text-white'
const btn = 'rounded-lg bg-[#d4b46a] px-4 py-2.5 text-sm font-semibold text-[#071426] disabled:opacity-50'

export default function AdminCustodyPage() {
  const router = useRouter()
  const { session, loading: authLoading } = useRoleGuard('admin')
  const [fund, setFund] = useState<FundEntry[]>([])
  const [investorLedger, setInvestorLedger] = useState<LedgerEntry[]>([])
  const [assetCode, setAssetCode] = useState('XAU')
  const [amount, setAmount] = useState('')
  const [movementType, setMovementType] = useState<string>('custody_receipt')
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    if (!session) return
    const [f, l] = await Promise.all([
      supabase
        .from('fund_asset_ledger')
        .select('id,asset_code,amount,direction,movement_type,description,reference,created_at,profiles(full_name)')
        .order('created_at', { ascending: false }),
      supabase
        .from('investor_asset_ledger')
        .select('id,investor_id,asset_code,amount,direction,balance_category,entry_type,description,reference,operation_id,created_at')
        .order('created_at', { ascending: false }),
    ])
    if (f.error || l.error) {
      setError(f.error?.message || l.error?.message || 'Could not load custody data')
    } else {
      setFund((f.data as FundEntry[]) || [])
      setInvestorLedger((l.data as LedgerEntry[]) || [])
      setError('')
    }
    setLoading(false)
  }, [session])

  useEffect(() => {
    if (!authLoading && session) void Promise.resolve().then(() => load())
  }, [authLoading, session, load])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    const { error: rpcError } = await supabase.rpc('record_fund_payment', {
      p_asset_code: assetCode,
      p_amount: Number(amount),
      p_movement_type: movementType,
      p_description: description.trim() || null,
      p_reference_number: reference.trim() || null,
    })
    setBusy(false)
    if (rpcError) setError(rpcError.message)
    else {
      setMessage('Custody movement recorded (investor ownership ledger was not modified).')
      setAmount('')
      setDescription('')
      setReference('')
      await load()
    }
  }

  function movementPdf(f: FundEntry) {
    void downloadPdf({
      filename: `dmex-custody-${f.id.slice(0, 8)}.pdf`,
      title: 'Fund Custody Movement Receipt',
      subtitle: 'DMEX - Vault and bank ledger',
      meta: [['Movement ID', f.id], ['Date', new Date(f.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })]],
      sections: [
        {
          title: 'Movement details',
          columns: ['Field', 'Value'],
          rows: [
            ['Asset', f.asset_code],
            ['Movement type', f.movement_type],
            ['Direction', f.direction],
            ['Signed amount', `${f.direction === 'increase' ? '+' : '-'}${show(Number(f.amount), f.asset_code)} ${f.asset_code}`],
            ['Description', f.description || '-'],
            ['Reference', f.reference || '-'],
            ['Recorded by', f.profiles?.[0]?.full_name || '-'],
          ],
        },
      ],
    })
  }

  function exportPdf() {
    void downloadPdf({
      filename: `dmex-fund-custody-${day(new Date())}.pdf`,
      title: 'Fund Custody Ledger',
      subtitle: 'DMEX - Reconciliation and movements',
      sections: [
        {
          title: 'Reconciliation matrix',
          columns: ['Asset', 'Fund custody', 'Investor ownership', 'Difference'],
          rows: ASSETS.map((a) => {
            const c = custody(a.code)
            const o = ownership(a.code)
            return [a.name + ' (' + a.code + ')', `${show(c, a.code)} ${a.unit}`, `${show(o, a.code)} ${a.unit}`, `${show(Number((c - o).toFixed(8)), a.code)} ${a.unit}`]
          }),
        },
        {
          title: 'Movements',
          columns: ['Date', 'Asset', 'Movement', 'Direction', 'Amount', 'Description', 'Reference'],
          rows: fund.map((f) => [
            day(f.created_at), f.asset_code, f.movement_type, f.direction,
            `${f.direction === 'increase' ? '+' : '-'}${show(Number(f.amount), f.asset_code)}`,
            f.description || '', f.reference || '',
          ]),
        },
      ],
    })
  }

  const custody = (code: string) => Number(
    fund
      .filter((f) => f.asset_code === code)
      .reduce((s, f) => s + (f.direction === 'increase' ? 1 : -1) * Number(f.amount), 0)
      .toFixed(8),
  )
  const ownership = (code: string) =>
    Number((
      investorLedger
        .filter((l) => l.asset_code === code && l.balance_category === 'capital')
        .reduce((s, l) => s + (l.direction === 'increase' ? 1 : -1) * Number(l.amount), 0)
      + (code === 'USD'
        ? investorLedger
            .filter((l) => l.asset_code === 'USD' && l.balance_category === 'profit')
            .reduce((s, l) => s + (l.direction === 'increase' ? 1 : -1) * Number(l.amount), 0)
        : 0)
    ).toFixed(8))

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">Loading custody...</main>
  }

  return (
    <main className="min-h-screen bg-[#071426] p-6 text-white md:p-10">
      <button onClick={() => router.push('/admin')} className="mb-8 text-sm text-[#d4b46a]">
        &lt;- Back to Dashboard
      </button>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#d4b46a]">Fund custodian ledger</h1>
          <p className="mt-2 text-slate-400">Vault and bank reality, reconciled against investor ownership.</p>
        </div>
        <button onClick={exportPdf} className="rounded-lg border border-[#c5a45e]/40 px-4 py-2 text-sm text-[#d4b46a]">
          Export PDF
        </button>
      </div>
      {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
      {message && <p className="mt-5 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{message}</p>}

      <section className={`${panel} mt-6`}>
        <h2 className="text-lg font-semibold text-[#d4b46a]">Reconciliation matrix</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="text-slate-400">
              <tr><th className="p-2">Asset</th><th className="p-2">Fund custody</th><th className="p-2">Investor ownership</th><th className="p-2">Difference</th></tr>
            </thead>
            <tbody>
              {ASSETS.map((a) => {
                const c = custody(a.code)
                const o = ownership(a.code)
                const diff = Number((c - o).toFixed(8))
                return (
                  <tr key={a.code} className="border-t border-slate-700">
                    <td className="p-2">{a.name} ({a.code})</td>
                    <td className="p-2 tabular-nums">{show(c, a.code)} {a.unit}</td>
                    <td className="p-2 tabular-nums">{show(o, a.code)} {a.unit}</td>
                    <td className={`p-2 tabular-nums ${Math.abs(diff) < 1e-6 ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {show(diff, a.code)} {a.unit}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Differences are flagged for manual investigation. Approving deposits or withdrawals never auto-mutates custody.
        </p>
      </section>

      <section className={`${panel} mt-6`}>
        <h2 className="text-lg font-semibold text-[#d4b46a]">Record manual custody movement</h2>
        <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-3">
          <select className={field} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
            {ASSETS.map((a) => <option key={a.code} value={a.code}>{a.name} ({a.code})</option>)}
          </select>
          <select className={field} value={movementType} onChange={(e) => setMovementType(e.target.value)}>
            {movements.map((m) => <option key={m} value={m}>{m.replaceAll('_', ' ')}</option>)}
          </select>
          <input className={field} type="number" step="any" min="0.000001" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <input className={field} placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
          <input className={field} placeholder="Reference" value={reference} onChange={(e) => setReference(e.target.value)} />
          <button className={btn} disabled={busy}>Record movement ({decreases.has(movementType) ? 'decrease' : 'increase'})</button>
        </form>
      </section>

      <section className={`${panel} mt-6`}>
        <h2 className="text-lg font-semibold text-[#d4b46a]">Recent custody movements</h2>
        {fund.length === 0 ? (
          <p className="mt-4 text-slate-400">No custody movements yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead className="text-slate-400">
                <tr><th className="p-2">Date</th><th className="p-2">Asset</th><th className="p-2">Movement</th><th className="p-2">Amount</th><th className="p-2">Description</th><th className="p-2">Reference</th><th className="p-2">PDF</th></tr>
              </thead>
              <tbody>
                {fund.slice(0, 100).map((f) => (
                  <tr key={f.id} className="border-t border-slate-700">
                    <td className="p-2 text-slate-300">{day(f.created_at)}</td>
                    <td className="p-2">{f.asset_code}</td>
                    <td className="p-2">{f.movement_type.replaceAll('_', ' ')}</td>
                    <td className={`p-2 tabular-nums ${f.direction === 'increase' ? 'text-green-400' : 'text-red-400'}`}>
                      {f.direction === 'increase' ? '+' : '-'}{show(Number(f.amount), f.asset_code)}
                    </td>
                    <td className="p-2 text-slate-400">{f.description || '-'}</td>
                    <td className="p-2 text-slate-400">{f.reference || '-'}</td>
                    <td className="p-2">
                      <button onClick={() => movementPdf(f)} className="rounded border border-[#c5a45e]/40 px-2 py-1 text-xs text-[#d4b46a]">PDF</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="mt-4 text-xs text-slate-500">USD custody value reference: {usd(custody('USD'))} USD.</p>
    </main>
  )
}
