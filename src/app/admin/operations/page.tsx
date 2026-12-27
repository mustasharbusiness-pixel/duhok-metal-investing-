'use client'

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, usd } from '@/lib/dmex'
import { useRoleGuard } from '@/lib/useRoleGuard'

type Asset = { code: string; name: string; unit: string; is_active: boolean }
type Operation = {
  id: string
  operation_number: number
  operation_type: string
  title: string
  description: string | null
  asset_code: string
  quantity_used: number
  valuation_price_usd: number
  valuation_basis: string | null
  status: string
  total_expenses_usd: number
  total_eligible_balance: number
  gross_result_usd: number | null
  net_result_usd: number | null
  profit_posted: boolean
  started_at: string | null
  closed_at: string | null
  trade_legs: Record<string, unknown> | null
  jewelry_details: Record<string, unknown> | null
  created_at: string
}
type Expense = { id: string; description: string; amount: number; asset_code: string; usd_valuation: number }
type Snapshot = {
  id: string
  investor_id: string
  asset_code: string
  eligible_balance: number
  valuation_price_usd: number
  eligible_value_usd: number
  profiles?: { full_name: string | null; email: string | null }[] | null
}
type Allocation = {
  id: string
  investor_id: string
  eligible_asset_code: string
  eligible_balance: number
  profit_usd: number
  status: string
  posted_at: string | null
  profiles?: { full_name: string | null; email: string | null }[] | null
}
type PartialClosing = {
  id: string
  tranche_number: number
  net_after_commissions_usd: number
  note: string | null
  details: Record<string, unknown> | null
  created_at: string
}

type LegForm = {
  short: boolean
  physicalQuantityKg: string
  localEntryPriceUsdPerKg: string
  localClosingPriceUsdPerKg: string
  brokerLots: string
  brokerEntryPriceUsdPerOz: string
  brokerClosePriceUsdPerOz: string
  localCommissionUsd: string
  brokerCommissionUsd: string
}
type TrancheForm = {
  closedQuantityKg: string
  closedBrokerLots: string
  localEntryPriceUsdPerKg: string
  localClosingPriceUsdPerKg: string
  brokerEntryPriceUsdPerOz: string
  brokerClosePriceUsdPerOz: string
  localCommissionUsd: string
  brokerCommissionUsd: string
  note: string
}
type JewelryForm = {
  metalAsset: string
  purity: string
  weightWithdrawnGrams: string
  laborCostPerGramUsd: string
  saleLaborPerGramUsd: string
  returnedScrapGrams: string
  transportationUsd: string
  commissionUsd: string
}

const panel = 'rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-5'
const field = 'w-full rounded-lg border border-slate-600 bg-[#071426] p-2.5 text-white text-sm'
const label = 'block text-xs text-slate-400 mb-1'
const btn = 'rounded-lg bg-[#d4b46a] px-4 py-2.5 text-sm font-semibold text-[#071426] disabled:opacity-50'
const secondaryBtn = 'rounded-lg border border-[#c5a45e]/40 px-4 py-2.5 text-sm text-[#d4b46a] disabled:opacity-50'
const opTypes = [
  ['local_sale_comex', 'Premium — sell local physical + buy broker hedge'],
  ['local_purchase_comex', 'Discount — buy local physical + sell broker hedge'],
  ['jewelry_manufacture', 'Jewelry manufacture'],
  ['bank_hedging', 'Bank hedging'],
] as const

const OZ_PER_LOT = 5000 // 0.01 lot = 50 oz
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const num = (v: string) => (v.trim() === '' ? 0 : Number(v))

function calcLeg(args: {
  short: boolean
  qtyKg: number
  localEntry: number
  localClose: number
  lots: number
  brokerEntry: number
  brokerClose: number
  localComm: number
  brokerComm: number
}) {
  const ounces = args.lots * OZ_PER_LOT
  const physical = r2(
    (args.short ? args.localEntry - args.localClose : args.localClose - args.localEntry) * args.qtyKg,
  )
  const hedge = r2(
    (args.short ? args.brokerClose - args.brokerEntry : args.brokerEntry - args.brokerClose) * ounces,
  )
  const before = r2(physical + hedge)
  const commissions = r2(args.localComm + args.brokerComm)
  return {
    ounces,
    equivalentKg: r2(ounces / 32.1507466),
    physical,
    hedge,
    before,
    commissions,
    netAfterCommissions: r2(before - commissions),
  }
}

const emptyLegs: LegForm = {
  short: true,
  physicalQuantityKg: '',
  localEntryPriceUsdPerKg: '',
  localClosingPriceUsdPerKg: '',
  brokerLots: '0',
  brokerEntryPriceUsdPerOz: '0',
  brokerClosePriceUsdPerOz: '0',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
}
const emptyTranche: TrancheForm = {
  closedQuantityKg: '',
  closedBrokerLots: '0',
  localEntryPriceUsdPerKg: '',
  localClosingPriceUsdPerKg: '',
  brokerEntryPriceUsdPerOz: '',
  brokerClosePriceUsdPerOz: '',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
  note: '',
}
const emptyJewelry: JewelryForm = {
  metalAsset: 'XAU',
  purity: '',
  weightWithdrawnGrams: '',
  laborCostPerGramUsd: '0',
  saleLaborPerGramUsd: '0',
  returnedScrapGrams: '0',
  transportationUsd: '0',
  commissionUsd: '0',
}

function legPayload(form: LegForm) {
  return {
    short: form.short,
    physicalQuantityKg: Number(form.physicalQuantityKg),
    localEntryPriceUsdPerKg: Number(form.localEntryPriceUsdPerKg),
    localClosingPriceUsdPerKg: Number(form.localClosingPriceUsdPerKg),
    brokerLots: num(form.brokerLots),
    brokerEntryPriceUsdPerOz: num(form.brokerEntryPriceUsdPerOz),
    brokerClosePriceUsdPerOz: num(form.brokerClosePriceUsdPerOz),
    localCommissionUsd: num(form.localCommissionUsd),
    brokerCommissionUsd: num(form.brokerCommissionUsd),
  }
}

function tranchePayload(form: TrancheForm, short: boolean) {
  return {
    short,
    closedQuantityKg: Number(form.closedQuantityKg),
    closedBrokerLots: num(form.closedBrokerLots),
    localEntryPriceUsdPerKg: Number(form.localEntryPriceUsdPerKg),
    localClosingPriceUsdPerKg: Number(form.localClosingPriceUsdPerKg),
    brokerEntryPriceUsdPerOz: Number(form.brokerEntryPriceUsdPerOz),
    brokerClosePriceUsdPerOz: Number(form.brokerClosePriceUsdPerOz),
    localCommissionUsd: num(form.localCommissionUsd),
    brokerCommissionUsd: num(form.brokerCommissionUsd),
  }
}

function numericFields(form: Record<string, string>) {
  const result: Record<string, number | string> = {}
  for (const [k, v] of Object.entries(form)) {
    result[k] = k !== 'hedgeDirection' && k !== 'metalAsset' && k !== 'purity' && v !== '' ? Number(v) : v
  }
  return result
}

function Breakdown({ calc, expenses }: { calc: ReturnType<typeof calcLeg>; expenses: number }) {
  return (
    <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <span className="text-slate-400">Local physical result</span>
        <p className={`text-sm font-semibold tabular-nums ${calc.physical >= 0 ? 'text-green-400' : 'text-red-400'}`}>
          {usd(calc.physical)} USD
        </p>
      </div>
      <div>
        <span className="text-slate-400">Broker hedge ({calc.ounces} oz)</span>
        <p className={`text-sm font-semibold tabular-nums ${calc.hedge >= 0 ? 'text-green-400' : 'text-red-400'}`}>
          {usd(calc.hedge)} USD
        </p>
      </div>
      <div>
        <span className="text-slate-400">Gross before commissions</span>
        <p className="text-sm font-semibold tabular-nums">{usd(calc.before)} USD</p>
      </div>
      <div>
        <span className="text-slate-400">Net after commissions &amp; extra expenses</span>
        <p className={`text-sm font-semibold tabular-nums ${calc.netAfterCommissions - expenses >= 0 ? 'text-green-400' : 'text-red-400'}`}>
          {usd(calc.netAfterCommissions - expenses)} USD
        </p>
      </div>
    </div>
  )
}

export default function AdminOperationsPage() {
  const router = useRouter()
  const { session, loading: authLoading } = useRoleGuard('admin')
  const [assets, setAssets] = useState<Asset[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [partials, setPartials] = useState<PartialClosing[]>([])

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [operationType, setOperationType] = useState<string>(opTypes[0][0])
  const [assetCode, setAssetCode] = useState('XAU')
  const [quantity, setQuantity] = useState('')
  const [valuationPrice, setValuationPrice] = useState('')
  const [valuationBasis, setValuationBasis] = useState('admin_recorded')

  const [expDesc, setExpDesc] = useState('')
  const [expAmount, setExpAmount] = useState('')
  const [expAsset, setExpAsset] = useState('USD')
  const [expUsd, setExpUsd] = useState('')
  const [legs, setLegs] = useState<LegForm>(emptyLegs)
  const [tranche, setTranche] = useState<TrancheForm>(emptyTranche)
  const [jewelry, setJewelry] = useState<JewelryForm>(emptyJewelry)
  const [closeGross, setCloseGross] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const selected = operations.find((o) => o.id === selectedId) || null
  const activeAssets = assets.filter((a) => a.is_active)
  const editable = selected ? ['draft', 'planned', 'active', 'closing'].includes(selected.status) : false
  const isPremium = selected ? selected.operation_type !== 'local_purchase_comex' : legs.short

  const legPreview = useMemo(
    () =>
      calcLeg({
        short: legs.short,
        qtyKg: num(legs.physicalQuantityKg),
        localEntry: num(legs.localEntryPriceUsdPerKg),
        localClose: num(legs.localClosingPriceUsdPerKg),
        lots: num(legs.brokerLots),
        brokerEntry: num(legs.brokerEntryPriceUsdPerOz),
        brokerClose: num(legs.brokerClosePriceUsdPerOz),
        localComm: num(legs.localCommissionUsd),
        brokerComm: num(legs.brokerCommissionUsd),
      }),
    [legs],
  )
  const tranchePreview = useMemo(
    () =>
      calcLeg({
        short: isPremium,
        qtyKg: num(tranche.closedQuantityKg),
        localEntry: num(tranche.localEntryPriceUsdPerKg),
        localClose: num(tranche.localClosingPriceUsdPerKg),
        lots: num(tranche.closedBrokerLots),
        brokerEntry: num(tranche.brokerEntryPriceUsdPerOz),
        brokerClose: num(tranche.brokerClosePriceUsdPerOz),
        localComm: num(tranche.localCommissionUsd),
        brokerComm: num(tranche.brokerCommissionUsd),
      }),
    [tranche, isPremium],
  )
  const closedKg = r2(partials.reduce((s, p) => s + Number(p.details?.closedQuantityKg ?? 0), 0))
  const closedLots = r2(partials.reduce((s, p) => s + Number(p.details?.closedBrokerLots ?? 0), 0))
  const baseKg = num(legs.physicalQuantityKg) || Number(selected?.quantity_used ?? 0)
  const baseLots = num(legs.brokerLots)
  const remainingKg = r2(Math.max(0, baseKg - closedKg))
  const remainingLots = r2(Math.max(0, baseLots - closedLots))

  const loadDetails = useCallback(async (id: string) => {
    const [ex, sn, al, pc] = await Promise.all([
      supabase.from('operation_expenses').select('id,description,amount,asset_code,usd_valuation').eq('operation_id', id).order('created_at'),
      supabase
        .from('operation_balance_snapshots')
        .select('id,investor_id,asset_code,eligible_balance,valuation_price_usd,eligible_value_usd,profiles(full_name, email)')
        .eq('operation_id', id)
        .order('eligible_balance', { ascending: false }),
      supabase
        .from('profit_allocations')
        .select('id,investor_id,eligible_asset_code,eligible_balance,profit_usd,status,posted_at,profiles(full_name, email)')
        .eq('operation_id', id)
        .order('created_at'),
      supabase
        .from('operation_partial_closings')
        .select('id,tranche_number,net_after_commissions_usd,note,details,created_at')
        .eq('operation_id', id)
        .order('tranche_number'),
    ])
    const err = ex.error || sn.error || al.error || pc.error
    if (err) throw err
    setExpenses((ex.data as Expense[]) || [])
    setSnapshots((sn.data as Snapshot[]) || [])
    setAllocations((al.data as Allocation[]) || [])
    setPartials((pc.data as PartialClosing[]) || [])
  }, [])

  const refresh = useCallback(async () => {
    const [a, o] = await Promise.all([
      supabase.from('assets').select('code,name,unit,is_active').order('code'),
      supabase
        .from('operations')
        .select(
          'id,operation_number,operation_type,title,description,asset_code,quantity_used,valuation_price_usd,valuation_basis,status,total_expenses_usd,total_eligible_balance,gross_result_usd,net_result_usd,profit_posted,started_at,closed_at,trade_legs,jewelry_details,created_at',
        )
        .order('created_at', { ascending: false }),
    ])
    if (a.error || o.error) throw a.error || o.error
    setAssets((a.data as Asset[]) || [])
    setOperations((o.data as Operation[]) || [])
  }, [])

  useEffect(() => {
    if (!session) return
    void (async () => {
      try {
        await refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load operations')
      } finally {
        setLoading(false)
      }
    })()
  }, [session, refresh])

  useEffect(() => {
    if (!selectedId) return
    void Promise.resolve()
      .then(() => loadDetails(selectedId))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load details'))
  }, [selectedId, loadDetails])

  function selectOperation(o: Operation) {
    setSelectedId(o.id)
    setCloseGross('')
    setError('')
    setMessage('')
    const saved = o.trade_legs
    const short = o.operation_type !== 'local_purchase_comex'
    setLegs({
      short,
      physicalQuantityKg: saved?.physicalQuantityKg != null ? String(saved.physicalQuantityKg) : String(o.quantity_used),
      localEntryPriceUsdPerKg: saved?.localEntryPriceUsdPerKg != null ? String(saved.localEntryPriceUsdPerKg) : '',
      localClosingPriceUsdPerKg: saved?.localClosingPriceUsdPerKg != null ? String(saved.localClosingPriceUsdPerKg) : '',
      brokerLots: saved?.brokerLots != null ? String(saved.brokerLots) : '0',
      brokerEntryPriceUsdPerOz: saved?.brokerEntryPriceUsdPerOz != null ? String(saved.brokerEntryPriceUsdPerOz) : '0',
      brokerClosePriceUsdPerOz: saved?.brokerClosePriceUsdPerOz != null ? String(saved.brokerClosePriceUsdPerOz) : '0',
      localCommissionUsd: saved?.localCommissionUsd != null ? String(saved.localCommissionUsd) : '0',
      brokerCommissionUsd: saved?.brokerCommissionUsd != null ? String(saved.brokerCommissionUsd) : '0',
    })
    setTranche({
      ...emptyTranche,
      localEntryPriceUsdPerKg: saved?.localEntryPriceUsdPerKg != null ? String(saved.localEntryPriceUsdPerKg) : '',
      localClosingPriceUsdPerKg: saved?.localClosingPriceUsdPerKg != null ? String(saved.localClosingPriceUsdPerKg) : '',
      brokerEntryPriceUsdPerOz: saved?.brokerEntryPriceUsdPerOz != null ? String(saved.brokerEntryPriceUsdPerOz) : '',
      brokerClosePriceUsdPerOz: saved?.brokerClosePriceUsdPerOz != null ? String(saved.brokerClosePriceUsdPerOz) : '',
    })
  }

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      setMessage(success)
      await refresh()
      if (selectedId) await loadDetails(selectedId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  async function createOperation(e: FormEvent) {
    e.preventDefault()
    await run(async () => {
      const { error: insertError } = await supabase.from('operations').insert({
        title: title.trim(),
        description: description.trim() || null,
        operation_type: operationType,
        asset_code: assetCode,
        quantity_used: Number(quantity),
        valuation_price_usd: Number(valuationPrice),
        valuation_basis: valuationBasis.trim() || null,
        status: 'draft',
        created_by: session?.userId,
      })
      if (insertError) throw insertError
      setTitle('')
      setDescription('')
      setQuantity('')
      setValuationPrice('')
    }, 'Draft operation created.')
  }

  async function markPlanned() {
    if (!selected) return
    await run(async () => {
      const { error: updateError } = await supabase
        .from('operations')
        .update({ status: 'planned' })
        .eq('id', selected.id)
      if (updateError) throw updateError
    }, 'Operation marked as planned.')
  }

  async function startOperation() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('start_operation', { p_operation_id: selected.id })
      if (rpcError) throw rpcError
    }, 'Operation started and investor balances snapshotted.')
  }

  async function addExpense(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('add_operation_expense', {
        p_operation_id: selected.id,
        p_description: expDesc.trim(),
        p_asset_code: expAsset,
        p_amount: Number(expAmount),
        p_usd_valuation: Number(expUsd),
      })
      if (rpcError) throw rpcError
      setExpDesc('')
      setExpAmount('')
      setExpUsd('')
    }, 'Extra expense recorded and deducted from net result.')
  }

  async function saveTradeLegs(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('save_operation_trade_legs', {
        p_operation_id: selected.id,
        p_legs: legPayload(legs),
      })
      if (rpcError) throw rpcError
    }, 'Trade legs saved — P&L computed and verified.')
  }

  async function saveJewelry(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('save_operation_jewelry_details', {
        p_operation_id: selected.id,
        p_details: numericFields(jewelry),
      })
      if (rpcError) throw rpcError
    }, 'Jewelry details saved and net result computed.')
  }

  async function recordPartial(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    await run(async () => {
      const payload = tranchePayload(tranche, isPremium)
      const { error: rpcError } = await supabase.rpc('record_operation_partial_closing', {
        p_operation_id: selected.id,
        p_legs: payload,
        p_note: tranche.note.trim() || null,
      })
      if (rpcError) throw rpcError
      setTranche((prev) => ({
        ...prev,
        closedQuantityKg: '',
        closedBrokerLots: '0',
        localCommissionUsd: '0',
        brokerCommissionUsd: '0',
        note: '',
      }))
    }, 'Partial closing tranche recorded.')
  }

  async function logJewelryCustody(direction: 'withdrawal' | 'return') {
    if (!selected) return
    await run(async () => {
      const weight = Number(jewelry.weightWithdrawnGrams)
      const isGold = jewelry.metalAsset === 'XAU'
      const metalAmount = isGold ? weight : Number((weight / 1000).toFixed(6))
      const metalCode = isGold ? 'XAU' : 'XAG'
      if (direction === 'withdrawal') {
        const { error: rpcError } = await supabase.rpc('record_fund_payment', {
          p_asset_code: metalCode,
          p_amount: metalAmount,
          p_movement_type: 'settlement_out',
          p_description: `Jewelry custody withdrawal for operation #${selected.operation_number}`,
          p_operation_id: selected.id,
        })
        if (rpcError) throw rpcError
      } else {
        const scrapKg = Number(jewelry.returnedScrapGrams) / 1000
        if (scrapKg > 0) {
          const { error: scrapError } = await supabase.rpc('record_fund_receipt', {
            p_asset_code: 'XAG',
            p_amount: Number(scrapKg.toFixed(6)),
            p_description: `Scrap return for operation #${selected.operation_number}`,
          })
          if (scrapError) throw scrapError
        }
        const laborRevenue = Number((weight * Number(jewelry.saleLaborPerGramUsd)).toFixed(2))
        if (laborRevenue > 0) {
          const { error: cashError } = await supabase.rpc('record_fund_receipt', {
            p_asset_code: 'USD',
            p_amount: laborRevenue,
            p_description: `Labor revenue for operation #${selected.operation_number}`,
          })
          if (cashError) throw cashError
        }
      }
    }, `Jewelry custody ${direction} logged.`)
  }

  async function closeOperation() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('close_operation', {
        p_operation_id: selected.id,
        p_gross_result_usd: closeGross.trim() === '' ? null : Number(closeGross),
      })
      if (rpcError) throw rpcError
    }, 'Operation closed and allocations calculated.')
  }

  async function approveProfits() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('approve_operation_profits', { p_operation_id: selected.id })
      if (rpcError) throw rpcError
    }, 'Profit/loss allocations posted to investor accounts.')
  }

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">Loading operations...</main>
  }

  return (
    <main className="min-h-screen bg-[#071426] p-5 text-white md:p-9">
      <div className="mx-auto max-w-6xl">
        <button onClick={() => router.push('/admin')} className="mb-6 text-sm text-[#d4b46a]">
          &lt;- Admin dashboard
        </button>
        <h1 className="text-3xl font-bold text-[#d4b46a]">Operations management</h1>
        <p className="mt-2 text-slate-400">
          Premium: sell local physical + buy broker hedge (0.01 lot = 50 oz, 1 lot = 5,000 oz). Discount: the reverse.
          Net = local result + hedge result - broker/office commissions - extra expenses.
        </p>
        {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
        {message && <p className="mt-5 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{message}</p>}

        <section className={`${panel} mt-7`}>
          <h2 className="text-xl font-semibold text-[#d4b46a]">Create operation</h2>
          <form onSubmit={createOperation} className="mt-4 grid gap-3 md:grid-cols-2">
            <input className={field} placeholder="Operation title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <select
              className={field}
              value={operationType}
              onChange={(e) => {
                setOperationType(e.target.value)
                setLegs((prev) => ({ ...prev, short: e.target.value !== 'local_purchase_comex' }))
              }}
            >
              {opTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <textarea className={field} placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <select className={field} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
                {activeAssets.map((a) => <option key={a.code} value={a.code}>{a.name} ({a.code})</option>)}
              </select>
              <input className={field} type="number" min="0.000001" step="any" placeholder="Quantity used (kg)" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
            </div>
            <input className={field} type="number" min="0.000001" step="any" placeholder="Valuation price USD per unit" value={valuationPrice} onChange={(e) => setValuationPrice(e.target.value)} required />
            <input className={field} placeholder="Valuation basis" value={valuationBasis} onChange={(e) => setValuationBasis(e.target.value)} />
            <button className={`${btn} md:col-span-2`} disabled={busy || !activeAssets.length}>Create draft</button>
          </form>
          <p className="mt-2 text-xs text-slate-500">
            Starting an operation snapshots eligible capital of active investors in the selected asset. Later deposits do not join that operation.
          </p>
        </section>

        <section className={`${panel} mt-6`}>
          <h2 className="text-xl font-semibold text-[#d4b46a]">Operations</h2>
          <div className="mt-4 grid gap-2 md:grid-cols-2">
            {operations.map((o) => (
              <button
                key={o.id}
                onClick={() => selectOperation(o)}
                className={`rounded-lg border p-4 text-left ${selectedId === o.id ? 'border-[#d4b46a] bg-[#17314d]' : 'border-slate-700 bg-[#071426]'}`}
              >
                <span className="font-semibold">#{o.operation_number} - {o.title}</span>
                <span className="mt-1 block text-sm text-slate-400">
                  {o.asset_code} &middot; {o.operation_type.replaceAll('_', ' ')} &middot; {o.status}
                </span>
              </button>
            ))}
            {!operations.length && <p className="text-slate-400">No operations created yet.</p>}
          </div>
        </section>

        {selected && (
          <section className={`${panel} mt-6 space-y-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700 pb-4">
              <div>
                <h2 className="text-2xl font-semibold">{selected.title}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  #{selected.operation_number} &middot; {selected.asset_code} {Number(selected.quantity_used).toLocaleString()} &middot;
                  {' '}valuation {usd(selected.valuation_price_usd)} USD/unit &middot;{' '}
                  <span className="text-[#d4b46a]">{isPremium ? 'Premium (sell physical / buy hedge)' : 'Discount (buy physical / sell hedge)'}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-[#c5a45e]/40 px-3 py-1 text-sm capitalize">{selected.status}</span>
                {selected.status === 'draft' && (
                  <button className={secondaryBtn} disabled={busy} onClick={markPlanned}>Mark planned</button>
                )}
                {['draft', 'planned'].includes(selected.status) && (
                  <button className={btn} disabled={busy || selected.valuation_price_usd <= 0} onClick={startOperation}>
                    Start &amp; snapshot
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4 text-sm">
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Eligible capital</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{Number(selected.total_eligible_balance).toLocaleString()} {selected.asset_code}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Extra expenses</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{usd(selected.total_expenses_usd)} USD</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Gross (after commissions)</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{selected.gross_result_usd == null ? '-' : usd(selected.gross_result_usd)} USD</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Net result (after expenses)</p>
                <p className={`mt-1 text-lg font-semibold tabular-nums ${(selected.net_result_usd ?? 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {selected.net_result_usd == null ? '-' : usd(selected.net_result_usd)} USD
                </p>
              </div>
            </div>

            {editable && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-[#d4b46a]">
                    {isPremium ? 'Premium trade legs — sell local physical, buy broker hedge (long)' : 'Discount trade legs — buy local physical, sell broker hedge (short)'}
                  </h3>
                  <span className="text-xs text-slate-400">Used for the full position; for staged exits use partial closings below</span>
                </div>
                <form onSubmit={saveTradeLegs} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>Physical quantity (kg)</label>
                    <input className={field} type="number" min="0.000001" step="any" value={legs.physicalQuantityKg} onChange={(e) => setLegs({ ...legs, physicalQuantityKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Local selling / entry price (USD/kg)' : 'Local buying / entry price (USD/kg)'}</label>
                    <input className={field} type="number" min="0" step="any" value={legs.localEntryPriceUsdPerKg} onChange={(e) => setLegs({ ...legs, localEntryPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Local buying / closing price (USD/kg)' : 'Local selling / closing price (USD/kg)'}</label>
                    <input className={field} type="number" min="0" step="any" value={legs.localClosingPriceUsdPerKg} onChange={(e) => setLegs({ ...legs, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Broker lots (0.01 = 50 oz; 1 = 5,000 oz)</label>
                    <input className={field} type="number" min="0" step="0.01" value={legs.brokerLots} onChange={(e) => setLegs({ ...legs, brokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Broker entry (buy) price (USD/oz)' : 'Broker entry (sell) price (USD/oz)'}</label>
                    <input className={field} type="number" min="0" step="any" value={legs.brokerEntryPriceUsdPerOz} onChange={(e) => setLegs({ ...legs, brokerEntryPriceUsdPerOz: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Broker closing (sell) price (USD/oz)' : 'Broker closing (buy) price (USD/oz)'}</label>
                    <input className={field} type="number" min="0" step="any" value={legs.brokerClosePriceUsdPerOz} onChange={(e) => setLegs({ ...legs, brokerClosePriceUsdPerOz: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Office / local commission (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={legs.localCommissionUsd} onChange={(e) => setLegs({ ...legs, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker commission (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={legs.brokerCommissionUsd} onChange={(e) => setLegs({ ...legs, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="flex items-end">
                    <button className={`${btn} w-full`} disabled={busy}>Save trade legs</button>
                  </div>
                </form>
                <Breakdown calc={legPreview} expenses={Number(selected.total_expenses_usd)} />
                {selected.trade_legs?.netAfterCommissionsUsd != null && (
                  <p className="mt-2 text-xs text-slate-400">
                    Saved result: physical {usd(Number(selected.trade_legs.physicalResultUsd ?? 0))} + hedge{' '}
                    {usd(Number(selected.trade_legs.hedgeResultUsd ?? 0))} - commissions{' '}
                    {usd(Number(selected.trade_legs.totalCommissionsUsd ?? 0))} ={' '}
                    <span className="text-[#d4b46a]">{usd(Number(selected.trade_legs.netAfterCommissionsUsd))} USD</span>
                    {' '}({Number(selected.trade_legs.hedgeOunces ?? 0)} oz hedge)
                  </p>
                )}
              </div>
            )}

            {editable && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-[#c5a45e]/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">Partial closings (up to 20 tranches)</h3>
                    <p className="text-xs text-slate-400">
                      Each tranche has its own closed kg, broker lots, prices and commissions. Prices default to the saved trade legs.
                    </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-300">
                    <p>Closed: {closedKg} kg / {closedLots} lots</p>
                    <p>Remaining: {remainingKg} kg / {remainingLots} lots</p>
                  </div>
                </div>
                <form onSubmit={recordPartial} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>Closed quantity this tranche (kg)</label>
                    <input className={field} type="number" min="0.000001" step="any" value={tranche.closedQuantityKg} onChange={(e) => setTranche({ ...tranche, closedQuantityKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Closed broker lots (0.01 = 50 oz)</label>
                    <input className={field} type="number" min="0" step="0.01" value={tranche.closedBrokerLots} onChange={(e) => setTranche({ ...tranche, closedBrokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Local entry price (USD/kg)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localEntryPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localEntryPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Local closing price (USD/kg)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localClosingPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Broker entry price (USD/oz)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerEntryPriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerEntryPriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Broker closing price (USD/oz)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerClosePriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerClosePriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Office / local commission this tranche (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localCommissionUsd} onChange={(e) => setTranche({ ...tranche, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker commission this tranche (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerCommissionUsd} onChange={(e) => setTranche({ ...tranche, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Note (optional)</label>
                    <input className={field} placeholder="e.g. first 1 kg exit" value={tranche.note} onChange={(e) => setTranche({ ...tranche, note: e.target.value })} />
                  </div>
                  <div className="sm:col-span-3">
                    <button className={btn} disabled={busy}>Record tranche #{partials.length + 1}</button>
                  </div>
                </form>
                <Breakdown calc={tranchePreview} expenses={0} />
              </div>
            )}

            {editable && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-[#d4b46a]">Extra expenses (broker / office / other costs)</h3>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {['Broker commission', 'Office commission', 'Transport / storage', 'Other expense'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setExpDesc(preset)}
                        className="rounded border border-slate-600 px-2 py-1 text-slate-300"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <form onSubmit={addExpense} className="mt-3 grid gap-2 md:grid-cols-5">
                  <input className={field} placeholder="Description" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} required />
                  <input className={field} type="number" step="any" min="0.000001" placeholder="Amount" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} required />
                  <select className={field} value={expAsset} onChange={(e) => setExpAsset(e.target.value)}>
                    {activeAssets.map((a) => <option key={a.code} value={a.code}>{a.code}</option>)}
                  </select>
                  <input className={field} type="number" step="any" min="0" placeholder="USD valuation" value={expUsd} onChange={(e) => setExpUsd(e.target.value)} required />
                  <button className={btn} disabled={busy}>Add expense</button>
                </form>
                <p className="mt-2 text-xs text-slate-500">
                  These USD valuations are deducted from the gross result at close, on top of the trade-leg / tranche commissions.
                </p>
                {expenses.length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-700 text-sm">
                    {expenses.map((x) => (
                      <li key={x.id} className="flex justify-between py-2">
                        <span>{x.description} ({x.amount} {x.asset_code})</span>
                        <span className="tabular-nums">{usd(x.usd_valuation)} USD</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {editable && selected.operation_type === 'jewelry_manufacture' && (
              <div className="rounded-lg border border-slate-700 p-4">
                <h3 className="font-semibold text-[#d4b46a]">Jewelry manufacture details</h3>
                <form onSubmit={saveJewelry} className="mt-3 grid gap-2 sm:grid-cols-2 text-sm">
                  <select className={field} value={jewelry.metalAsset} onChange={(e) => setJewelry({ ...jewelry, metalAsset: e.target.value })}>
                    <option value="XAU">Gold (XAU)</option>
                    <option value="XAG">Silver (XAG)</option>
                  </select>
                  <input className={field} placeholder="Purity" value={jewelry.purity} onChange={(e) => setJewelry({ ...jewelry, purity: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder="Weight withdrawn (g)" value={jewelry.weightWithdrawnGrams} onChange={(e) => setJewelry({ ...jewelry, weightWithdrawnGrams: e.target.value })} required />
                  <input className={field} type="number" step="any" placeholder="Labor cost USD/g" value={jewelry.laborCostPerGramUsd} onChange={(e) => setJewelry({ ...jewelry, laborCostPerGramUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder="Sale labor USD/g" value={jewelry.saleLaborPerGramUsd} onChange={(e) => setJewelry({ ...jewelry, saleLaborPerGramUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder="Returned scrap (g)" value={jewelry.returnedScrapGrams} onChange={(e) => setJewelry({ ...jewelry, returnedScrapGrams: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder="Transportation USD" value={jewelry.transportationUsd} onChange={(e) => setJewelry({ ...jewelry, transportationUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder="Commission USD" value={jewelry.commissionUsd} onChange={(e) => setJewelry({ ...jewelry, commissionUsd: e.target.value })} />
                  <button className={`${btn} sm:col-span-2`} disabled={busy}>Save jewelry details</button>
                  {['active', 'closing'].includes(selected.status) && (
                    <div className="flex gap-2 sm:col-span-2">
                      <button type="button" className={`${secondaryBtn} flex-1`} disabled={busy} onClick={() => logJewelryCustody('withdrawal')}>
                        Log custody withdrawal
                      </button>
                      <button type="button" className={`${secondaryBtn} flex-1`} disabled={busy} onClick={() => logJewelryCustody('return')}>
                        Log custody return
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}

            {['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/30 p-4">
                <h3 className="font-semibold text-[#d4b46a]">Close operation</h3>
                <p className="mt-1 text-sm text-slate-400">
                  Leave gross blank to use the recorded partial-closing tranches, jewelry details or trade legs.
                  Extra expenses are deducted automatically to produce the net USD distributed to investors.
                </p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <input
                    className={`${field} max-w-xs`}
                    type="number"
                    step="any"
                    placeholder="Manual gross result USD (optional)"
                    value={closeGross}
                    onChange={(e) => setCloseGross(e.target.value)}
                  />
                  <button className={btn} disabled={busy} onClick={closeOperation}>
                    Close &amp; calculate allocations
                  </button>
                </div>
              </div>
            )}

            {partials.length > 0 && (
              <div>
                <h3 className="font-semibold text-[#d4b46a]">Partial closing tranches</h3>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="text-slate-400">
                      <tr>
                        <th className="p-2">#</th><th className="p-2">Kg</th><th className="p-2">Lots (oz)</th>
                        <th className="p-2">Local</th><th className="p-2">Broker</th><th className="p-2">Commissions</th>
                        <th className="p-2">Net USD</th><th className="p-2">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {partials.map((p) => {
                        const d = p.details || {}
                        return (
                          <tr key={p.id} className="border-t border-slate-700">
                            <td className="p-2">{p.tranche_number}</td>
                            <td className="p-2 tabular-nums">{Number(d.closedQuantityKg ?? 0)}</td>
                            <td className="p-2 tabular-nums">{Number(d.closedBrokerLots ?? 0)} ({Number(d.hedgeOunces ?? 0)} oz)</td>
                            <td className="p-2 tabular-nums">{usd(Number(d.physicalResultUsd ?? 0))}</td>
                            <td className="p-2 tabular-nums">{usd(Number(d.hedgeResultUsd ?? 0))}</td>
                            <td className="p-2 tabular-nums">{usd(Number(d.totalCommissionsUsd ?? 0))}</td>
                            <td className={`p-2 tabular-nums ${p.net_after_commissions_usd >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                              {usd(p.net_after_commissions_usd)}
                            </td>
                            <td className="p-2 text-slate-400">{p.note || '-'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {snapshots.length > 0 && (
              <div>
                <h3 className="font-semibold text-[#d4b46a]">Start balance snapshots ({snapshots.length})</h3>
                <table className="mt-2 w-full text-left text-sm">
                  <thead className="text-slate-400">
                    <tr><th className="p-2">Investor</th><th className="p-2">Eligible balance</th><th className="p-2">Price USD</th><th className="p-2">Eligible value</th></tr>
                  </thead>
                  <tbody>
                    {snapshots.map((s) => (
                      <tr key={s.id} className="border-t border-slate-700">
                        <td className="p-2">{s.profiles?.[0]?.full_name || s.profiles?.[0]?.email || s.investor_id}</td>
                        <td className="p-2 tabular-nums">{Number(s.eligible_balance).toLocaleString()} {s.asset_code}</td>
                        <td className="p-2 tabular-nums">{usd(s.valuation_price_usd)}</td>
                        <td className="p-2 tabular-nums">{usd(s.eligible_value_usd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {selected.status === 'closed' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="font-semibold text-[#d4b46a]">Profit / loss allocations</h3>
                  {!selected.profit_posted && (
                    <button className={btn} disabled={busy} onClick={approveProfits}>
                      Post allocations to investor accounts
                    </button>
                  )}
                  {selected.profit_posted && <span className="text-sm text-emerald-400">Posted</span>}
                </div>
                <table className="mt-3 w-full text-left text-sm">
                  <thead className="text-slate-400">
                    <tr><th className="p-2">Investor</th><th className="p-2">Eligible</th><th className="p-2">Profit / loss USD</th><th className="p-2">Status</th></tr>
                  </thead>
                  <tbody>
                    {allocations.map((a) => (
                      <tr key={a.id} className="border-t border-slate-700">
                        <td className="p-2">{a.profiles?.[0]?.full_name || a.profiles?.[0]?.email || a.investor_id}</td>
                        <td className="p-2 tabular-nums">{a.eligible_balance} {a.eligible_asset_code}</td>
                        <td className={`p-2 tabular-nums ${a.profit_usd >= 0 ? 'text-green-400' : 'text-red-400'}`}>{usd(a.profit_usd)}</td>
                        <td className="p-2 capitalize">{a.status}{a.posted_at ? ` (${day(a.posted_at)})` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!allocations.length && <p className="mt-2 text-sm text-slate-400">No allocation rows.</p>}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  )
}
