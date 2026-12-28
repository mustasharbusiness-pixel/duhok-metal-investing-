'use client'

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, usd } from '@/lib/dmex'
import { downloadPdf, type PdfSection } from '@/lib/pdf'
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
  bank_hedging_details: Record<string, unknown> | null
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
  brokerLots: string
  brokerEntryPriceUsdPerOz: string
}
type TrancheForm = {
  closedQuantityKg: string
  closedBrokerLots: string
  localClosingPriceUsdPerKg: string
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
type BankHedgingForm = {
  freeSwapBroker: string
  swapBroker: string
  buySellProfitUsd: string
  capitalUsedUsd: string
  brokerLots: string
  swapUsd: string
  localCommissionUsd: string
  brokerCommissionUsd: string
}
type BankTrancheForm = {
  closedBrokerLots: string
  capitalUsedUsd: string
  buySellProfitUsd: string
  swapUsd: string
  localCommissionUsd: string
  brokerCommissionUsd: string
  note: string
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

// XAG: 1.0 lot = 5,000 oz, minimum lot step 0.01 (50 oz);
// XAU: 1.0 lot = 100 oz, minimum lot step 0.001 (0.1 oz).
const ozPerLot = (assetCode: string) => (assetCode === 'XAU' ? 100 : assetCode === 'XAG' ? 5000 : 0)
const lotStep = (assetCode: string) => (assetCode === 'XAU' ? 0.001 : assetCode === 'XAG' ? 0.01 : 0.001)
// Gold physical quantities and local prices are in grams / USD per gram;
// silver physical quantities and local prices are in kilograms / USD per kg.
const qtyUnit = (assetCode: string) => (assetCode === 'XAU' ? 'g' : 'kg')
const qtyWord = (assetCode: string) => (assetCode === 'XAU' ? 'grams' : 'kg')
const priceUnit = (assetCode: string) => `USD/${qtyUnit(assetCode)}`
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const num = (v: string) => (v.trim() === '' ? 0 : Number(v))
const errorMessage = (e: unknown, fallback: string) => {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message?: unknown }).message === 'string') {
    return (e as { message: string }).message
  }
  return e instanceof Error ? e.message : fallback
}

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
  ozPerLot: number
}) {
  const ounces = args.lots * args.ozPerLot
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
    ozPerLot: args.ozPerLot,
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
  brokerLots: '0.01',
  brokerEntryPriceUsdPerOz: '',
}
const emptyTranche: TrancheForm = {
  closedQuantityKg: '',
  closedBrokerLots: '0',
  localClosingPriceUsdPerKg: '',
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
const emptyBank: BankHedgingForm = {
  freeSwapBroker: '',
  swapBroker: '',
  buySellProfitUsd: '',
  capitalUsedUsd: '0',
  brokerLots: '0',
  swapUsd: '0',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
}
const emptyBankTranche: BankTrancheForm = {
  closedBrokerLots: '0',
  capitalUsedUsd: '0',
  buySellProfitUsd: '',
  swapUsd: '0',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
  note: '',
}

function legPayload(form: LegForm) {
  return {
    short: form.short,
    physicalQuantityKg: Number(form.physicalQuantityKg),
    localEntryPriceUsdPerKg: Number(form.localEntryPriceUsdPerKg),
    brokerLots: num(form.brokerLots),
    brokerEntryPriceUsdPerOz: num(form.brokerEntryPriceUsdPerOz),
  }
}

function tranchePayload(form: TrancheForm, short: boolean, fullClose: boolean) {
  return {
    short,
    fullClose,
    ...(fullClose
      ? {}
      : {
          closedQuantityKg: Number(form.closedQuantityKg),
          closedBrokerLots: num(form.closedBrokerLots),
        }),
    localClosingPriceUsdPerKg: Number(form.localClosingPriceUsdPerKg),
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

function Breakdown({
  calc,
  expenses,
  short,
  entryQty,
  closedQty,
  localEntry,
  localClose,
  brokerEntry,
  brokerClose,
  lots,
  finalClosing,
  snapshots,
}: {
  calc: ReturnType<typeof calcLeg>
  expenses: number
  short: boolean
  entryQty: number
  closedQty: number
  localEntry: number
  localClose: number
  brokerEntry: number
  brokerClose: number
  lots: number
  finalClosing: boolean
  snapshots: Snapshot[]
}) {
  const expenseThis = finalClosing ? expenses : 0
  const netThis = r2(calc.netAfterCommissions - expenseThis)
  const diff = short ? brokerClose - brokerEntry : brokerEntry - brokerClose
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-[#071426] p-3 text-xs">
      <p className="font-semibold text-[#d4b46a]">Live P&amp;L calculation preview</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="text-slate-400">Total operation {short ? 'sale' : 'purchase'} (entry)</span>
          <p className="tabular-nums">{entryQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(entryQty * localEntry))} USD</p>
        </div>
        <div>
          <span className="text-slate-400">This closing {short ? 'sale' : 'purchase'} value</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(closedQty * localEntry))} USD</p>
        </div>
        <div>
          <span className="text-slate-400">This closing local {short ? 'buy / settlement' : 'sale / proceeds'}</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localClose)} = {usd(r2(closedQty * localClose))} USD</p>
        </div>
        <div>
          <span className="text-slate-400">Local physical result</span>
          <p className={`font-semibold tabular-nums ${calc.physical >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(calc.physical)} USD
          </p>
        </div>
        <div>
          <span className="text-slate-400">Broker price difference ({short ? 'close - entry, long hedge' : 'entry - close, short hedge'})</span>
          <p className="tabular-nums">{diff.toFixed(4)} USD/oz x {lots} lots x {calc.ozPerLot} oz/lot ({calc.ounces} oz)</p>
        </div>
        <div>
          <span className="text-slate-400">Broker hedge result</span>
          <p className={`font-semibold tabular-nums ${calc.hedge >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(calc.hedge)} USD
          </p>
        </div>
        <div>
          <span className="text-slate-400">Gross before commissions</span>
          <p className="text-sm font-semibold tabular-nums">{usd(calc.before)} USD</p>
        </div>
        <div>
          <span className="text-slate-400">Net after commissions ({usd(calc.commissions)} USD) &amp; {finalClosing ? 'extra expenses' : 'no extra expenses yet'}</span>
          <p className={`text-sm font-semibold tabular-nums ${netThis >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(netThis)} USD
          </p>
        </div>
      </div>
      {snapshots.length > 0 && (
        <div className="overflow-x-auto pt-1">
          <p className="mb-1 text-slate-400">Investor profit shares for this closing (posted automatically when recorded)</p>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-700 text-slate-400">
                <th className="p-1">Investor</th>
                <th className="p-1">Share %</th>
                <th className="p-1 text-right">Profit / loss USD</th>
              </tr>
            </thead>
            <tbody>
              {investorShareRows(snapshots, netThis, netThis).map((r, i) => (
                <tr key={i} className="border-b border-slate-800">
                  <td className="p-1">{r[0]}</td>
                  <td className="p-1">{r[4]}</td>
                  <td className={`p-1 text-right tabular-nums ${Number(r[5]) >= 0 ? 'text-green-400' : 'text-red-400'}`}>{r[5]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function calcBank(args: {
  buySellProfitUsd: number
  capitalUsedUsd: number
  brokerLots: number
  swapUsd: number
  localCommissionUsd: number
  brokerCommissionUsd: number
  ozPerLot: number
}) {
  const commissions = r2(args.localCommissionUsd + args.brokerCommissionUsd)
  return {
    ounces: r2(args.brokerLots * args.ozPerLot),
    beforeCommissions: r2(args.buySellProfitUsd + args.swapUsd),
    commissions,
    netProfit: r2(args.buySellProfitUsd + args.swapUsd - commissions),
  }
}

function bankPayload(form: BankHedgingForm) {
  return {
    freeSwapBroker: form.freeSwapBroker.trim() || null,
    swapBroker: form.swapBroker.trim() || null,
    buySellProfitUsd: num(form.buySellProfitUsd),
    capitalUsedUsd: num(form.capitalUsedUsd),
    brokerLots: num(form.brokerLots),
    swapUsd: num(form.swapUsd),
    localCommissionUsd: num(form.localCommissionUsd),
    brokerCommissionUsd: num(form.brokerCommissionUsd),
  }
}

function bankTranchePayload(form: BankTrancheForm) {
  return {
    closedBrokerLots: num(form.closedBrokerLots),
    capitalUsedUsd: num(form.capitalUsedUsd),
    buySellProfitUsd: num(form.buySellProfitUsd),
    swapUsd: num(form.swapUsd),
    localCommissionUsd: num(form.localCommissionUsd),
    brokerCommissionUsd: num(form.brokerCommissionUsd),
  }
}

function strategyLabel(type: string) {
  if (type === 'local_sale_comex') return 'Premium (sell physical / buy hedge)'
  if (type === 'local_purchase_comex') return 'Discount (buy physical / sell hedge)'
  if (type === 'bank_hedging') return 'Bank hedging (two brokers / global swap)'
  if (type === 'jewelry_manufacture') return 'Jewelry manufacture'
  return type.replaceAll('_', ' ')
}

function trancheColumns(isBank: boolean, assetCode: string): string[] {
  return isBank
    ? ['#', 'Lots (oz)', 'Capital used', 'Buy/sell profit', 'Global swap', 'Commissions', 'Net USD', 'Note']
    : ['#', 'Type', `Qty (${qtyUnit(assetCode)})`, 'Lots (oz)', 'Local P/L', 'Hedge P/L', 'Commissions', 'Net USD', 'Note']
}

function trancheRow(p: PartialClosing, isBank: boolean): (string | number)[] {
  const d = p.details || {}
  if (isBank) {
    return [
      p.tranche_number,
      `${Number(d.closedBrokerLots ?? 0)} (${Number(d.hedgeOunces ?? 0)} oz)`,
      usd(Number(d.capitalUsedUsd ?? 0)),
      usd(Number(d.buySellProfitUsd ?? 0)),
      usd(Number(d.swapUsd ?? 0)),
      usd(Number(d.totalCommissionsUsd ?? 0)),
      usd(p.net_after_commissions_usd),
      p.note || '-',
    ]
  }
  return [
    p.tranche_number,
    d.closingType === 'full' ? 'Full' : 'Partial',
    Number(d.closedQuantityKg ?? 0),
    `${Number(d.closedBrokerLots ?? 0)} (${Number(d.hedgeOunces ?? 0)} oz)`,
    usd(Number(d.physicalResultUsd ?? 0)),
    usd(Number(d.hedgeResultUsd ?? 0)),
    usd(Number(d.totalCommissionsUsd ?? 0)),
    usd(p.net_after_commissions_usd),
    p.note || '-',
  ]
}

function investorName(s: Snapshot) {
  return s.profiles?.[0]?.full_name?.trim() || s.profiles?.[0]?.email || s.investor_id
}

function investorShareRows(
  rows: Snapshot[],
  thisClosingUsd: number,
  cumulativeNetUsd: number,
): (string | number)[][] {
  const total = rows.reduce((sum, s) => sum + Number(s.eligible_value_usd || 0), 0)
  let allocatedThis = 0
  let allocatedCum = 0
  return rows.map((s, index) => {
    const share = total > 0 ? Number(s.eligible_value_usd || 0) / total : 0
    const isLast = index === rows.length - 1
    const partThis = isLast ? r2(thisClosingUsd - allocatedThis) : r2(thisClosingUsd * share)
    const partCum = isLast ? r2(cumulativeNetUsd - allocatedCum) : r2(cumulativeNetUsd * share)
    allocatedThis = r2(allocatedThis + partThis)
    allocatedCum = r2(allocatedCum + partCum)
    return [
      investorName(s),
      s.profiles?.[0]?.email || '-',
      `${Number(s.eligible_balance).toLocaleString('en-US')} ${s.asset_code}`,
      usd(Number(s.eligible_value_usd || 0)),
      `${(share * 100).toFixed(2)}%`,
      partThis,
      partCum,
    ]
  })
}

const INVESTOR_SHARE_COLUMNS = [
  'Investor',
  'Email',
  'Eligible capital',
  'Eligible value USD',
  'Share %',
  'This closing USD',
  'Cumulative net USD',
]

const POLICY_NOTE =
  'Investor shares follow the Start & snapshot policy: eligible capital of each active investor in the operation asset at start, valued at the operation USD valuation price. Deposits or withdrawals after start do not change this operation\'s shares.'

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

  const [wizardStep, setWizardStep] = useState<1 | 2>(1)
  const [closeMode, setCloseMode] = useState<'partial' | 'full'>('partial')
  const [showMoreTools, setShowMoreTools] = useState(false)
  const [opQuery, setOpQuery] = useState('')
  const [opStatusFilter, setOpStatusFilter] = useState<'active' | 'closed' | 'all'>('active')

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [operationType, setOperationType] = useState<string>('local_sale_comex')
  const [assetCode, setAssetCode] = useState('XAG')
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
  const [bank, setBank] = useState<BankHedgingForm>(emptyBank)
  const [bankTranche, setBankTranche] = useState<BankTrancheForm>(emptyBankTranche)
  const [closeGross, setCloseGross] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const selected = operations.find((o) => o.id === selectedId) || null
  const nextOperationNumber = useMemo(
    () => operations.reduce((max, o) => Math.max(max, Number(o.operation_number || 0)), 0) + 1,
    [operations],
  )
  const activeAssets = assets.filter((a) => a.is_active)
  const editable = selected ? ['draft', 'planned', 'active', 'closing'].includes(selected.status) : false
  const isPremium = selected ? selected.operation_type !== 'local_purchase_comex' : legs.short
  const isBank = selected?.operation_type === 'bank_hedging'
  const isJewelry = selected?.operation_type === 'jewelry_manufacture'
  const filteredOperations = useMemo(() => {
    const q = opQuery.trim().toLowerCase()
    return operations.filter((o) => {
      const statusOk =
        opStatusFilter === 'all' ? true : opStatusFilter === 'closed' ? o.status === 'closed' : o.status !== 'closed'
      if (!statusOk) return false
      if (!q) return true
      const hay = `#${o.operation_number} ${o.title} ${o.asset_code} ${o.operation_type} ${o.status} ${o.description || ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [operations, opQuery, opStatusFilter])

  const entryOunces = r2(num(legs.brokerLots) * ozPerLot(selected?.asset_code || assetCode))
  const entrySaved = Boolean(
    selected?.trade_legs?.localEntryPriceUsdPerKg != null &&
      selected?.trade_legs?.brokerEntryPriceUsdPerOz != null &&
      selected?.trade_legs?.brokerLots != null,
  )
  const entryLocked = partials.length > 0
  const tranchePreview = useMemo(
    () =>
      calcLeg({
        short: isPremium,
        qtyKg: num(tranche.closedQuantityKg),
        localEntry: Number(selected?.trade_legs?.localEntryPriceUsdPerKg ?? num(legs.localEntryPriceUsdPerKg)),
        localClose: num(tranche.localClosingPriceUsdPerKg),
        lots: num(tranche.closedBrokerLots),
        brokerEntry: Number(selected?.trade_legs?.brokerEntryPriceUsdPerOz ?? num(legs.brokerEntryPriceUsdPerOz)),
        brokerClose: num(tranche.brokerClosePriceUsdPerOz),
        localComm: num(tranche.localCommissionUsd),
        brokerComm: num(tranche.brokerCommissionUsd),
        ozPerLot: ozPerLot(selected?.asset_code || assetCode),
      }),
    [tranche, isPremium, selected, legs, assetCode],
  )
  const bankPreview = useMemo(
    () =>
      calcBank({
        buySellProfitUsd: num(bank.buySellProfitUsd),
        capitalUsedUsd: num(bank.capitalUsedUsd),
        brokerLots: num(bank.brokerLots),
        swapUsd: num(bank.swapUsd),
        localCommissionUsd: num(bank.localCommissionUsd),
        brokerCommissionUsd: num(bank.brokerCommissionUsd),
        ozPerLot: ozPerLot(selected?.asset_code || assetCode),
      }),
    [bank, selected, assetCode],
  )
  const bankTranchePreview = useMemo(
    () =>
      calcBank({
        buySellProfitUsd: num(bankTranche.buySellProfitUsd),
        capitalUsedUsd: num(bankTranche.capitalUsedUsd),
        brokerLots: num(bankTranche.closedBrokerLots),
        swapUsd: num(bankTranche.swapUsd),
        localCommissionUsd: num(bankTranche.localCommissionUsd),
        brokerCommissionUsd: num(bankTranche.brokerCommissionUsd),
        ozPerLot: ozPerLot(selected?.asset_code || assetCode),
      }),
    [bankTranche, selected, assetCode],
  )
  const closedKg = r2(partials.reduce((s, p) => s + Number(p.details?.closedQuantityKg ?? 0), 0))
  const closedLots = r2(partials.reduce((s, p) => s + Number(p.details?.closedBrokerLots ?? 0), 0))
  const baseKg = Number(selected?.trade_legs?.physicalQuantityKg ?? legs.physicalQuantityKg) || Number(selected?.quantity_used ?? 0)
  const baseLots = Number(selected?.trade_legs?.brokerLots ?? num(legs.brokerLots))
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
    const rows = (pc.data as PartialClosing[]) || []
    setPartials(rows)
    return rows
  }, [])

  const refresh = useCallback(async () => {
    const [a, o] = await Promise.all([
      supabase.from('assets').select('code,name,unit,is_active').order('code'),
      supabase
        .from('operations')
        .select(
          'id,operation_number,operation_type,title,description,asset_code,quantity_used,valuation_price_usd,valuation_basis,status,total_expenses_usd,total_eligible_balance,gross_result_usd,net_result_usd,profit_posted,started_at,closed_at,trade_legs,jewelry_details,bank_hedging_details,created_at',
        )
        .order('created_at', { ascending: false }),
    ])
    if (a.error || o.error) throw a.error || o.error
    const rows = (o.data as Operation[]) || []
    setAssets((a.data as Asset[]) || [])
    setOperations(rows)
    return rows
  }, [])

  useEffect(() => {
    if (!session) return
    void (async () => {
      try {
        await refresh()
      } catch (e) {
        setError(errorMessage(e, 'Could not load operations'))
      } finally {
        setLoading(false)
      }
    })()
  }, [session, refresh])

  function syncClosingQuantities(op: Operation, rows: PartialClosing[]) {
    if (op.operation_type === 'bank_hedging' || op.trade_legs?.localEntryPriceUsdPerKg == null) return
    const entryKg = Number(op.trade_legs.physicalQuantityKg ?? op.quantity_used)
    const entryLots = Number(op.trade_legs.brokerLots ?? 0)
    const doneKg = r2(rows.reduce((s, p) => s + Number(p.details?.closedQuantityKg ?? 0), 0))
    const doneLots = r2(rows.reduce((s, p) => s + Number(p.details?.closedBrokerLots ?? 0), 0))
    const leftKg = r2(Math.max(0, entryKg - doneKg))
    const leftLots = r2(Math.max(0, entryLots - doneLots))
    setTranche((prev) => ({
      ...prev,
      closedQuantityKg: leftKg > 0 ? String(leftKg) : '',
      closedBrokerLots: String(leftLots),
    }))
  }

  useEffect(() => {
    if (!selectedId) return
    void Promise.resolve()
      .then(async () => {
        const rows = await loadDetails(selectedId)
        const op = operations.find((o) => o.id === selectedId)
        if (op) syncClosingQuantities(op, rows)
      })
      .catch((e: unknown) => setError(errorMessage(e, 'Could not load details')))
  }, [selectedId, loadDetails, operations])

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
      brokerLots: saved?.brokerLots != null ? String(saved.brokerLots) : String(lotStep(o.asset_code)),
      brokerEntryPriceUsdPerOz: saved?.brokerEntryPriceUsdPerOz != null ? String(saved.brokerEntryPriceUsdPerOz) : '',
    })
    setTranche({ ...emptyTranche })
    const bh = o.bank_hedging_details
    setBank({
      freeSwapBroker: bh?.freeSwapBroker != null ? String(bh.freeSwapBroker) : '',
      swapBroker: bh?.swapBroker != null ? String(bh.swapBroker) : '',
      buySellProfitUsd: bh?.buySellProfitUsd != null ? String(bh.buySellProfitUsd) : '',
      capitalUsedUsd: bh?.capitalUsedUsd != null ? String(bh.capitalUsedUsd) : '0',
      brokerLots: bh?.brokerLots != null ? String(bh.brokerLots) : String(lotStep(o.asset_code)),
      swapUsd: bh?.swapUsd != null ? String(bh.swapUsd) : '0',
      localCommissionUsd: bh?.localCommissionUsd != null ? String(bh.localCommissionUsd) : '0',
      brokerCommissionUsd: bh?.brokerCommissionUsd != null ? String(bh.brokerCommissionUsd) : '0',
    })
    setBankTranche({
      ...emptyBankTranche,
      swapUsd: bh?.swapUsd != null ? String(bh.swapUsd) : '0',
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
      setError(errorMessage(e, 'Action failed'))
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

  async function recordOperationAndEntry(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { data, error: rpcError } = await supabase.rpc('create_and_record_operation', {
        p_title: title.trim(),
        p_operation_type: operationType,
        p_asset_code: assetCode,
        p_quantity: num(legs.physicalQuantityKg),
        p_local_entry: num(legs.localEntryPriceUsdPerKg),
        p_broker_entry: num(legs.brokerEntryPriceUsdPerOz),
        p_lots: num(legs.brokerLots),
        p_description: description.trim() || null,
      })
      if (rpcError) throw rpcError
      const created = data as { id?: string; operation_number?: number; snapshotCount?: number } | null
      const newId = String(created?.id || '')
      const rows = await refresh()
      if (newId) {
        setSelectedId(newId)
        await loadDetails(newId)
      }
      const fresh = rows.find((o) => o.id === newId)
      if (fresh) entryPdf(fresh)
      setTitle('')
      setDescription('')
      setLegs((prev) => ({
        ...prev,
        physicalQuantityKg: '',
        localEntryPriceUsdPerKg: '',
        brokerEntryPriceUsdPerOz: '',
      }))
      setCloseMode('partial')
      setWizardStep(2)
      const snapCount = Number(created?.snapshotCount ?? 0)
      setMessage(
        snapCount > 0
          ? `Operation #${created?.operation_number ?? ''} recorded, entry PDF exported, and ${snapCount} investor snapshot(s) captured — ready for Step 2 closing.`
          : `Operation #${created?.operation_number ?? ''} recorded and entry PDF exported. No eligible investor capital was found in ${assetCode}; add investors and approve a deposit before recording a closing so P&L can be divided.`,
      )
    } catch (e) {
      setError(errorMessage(e, 'Action failed'))
    } finally {
      setBusy(false)
    }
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
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { data: saved, error: rpcError } = await supabase.rpc('save_operation_trade_legs', {
        p_operation_id: selected.id,
        p_legs: legPayload(legs),
      })
      if (rpcError) throw rpcError
      const rows = await refresh()
      if (selectedId) await loadDetails(selectedId)
      const fresh = rows.find((o) => o.id === selected.id) || { ...selected, trade_legs: saved }
      entryPdf(fresh)
      setMessage('Entry data recorded and PDF exported — now record partial or full closings.')
    } catch (e) {
      setError(errorMessage(e, 'Action failed'))
    } finally {
      setBusy(false)
    }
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

  async function saveBankHedging(e: FormEvent) {
    e.preventDefault()
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('save_operation_bank_hedging_details', {
        p_operation_id: selected.id,
        p_details: bankPayload(bank),
      })
      if (rpcError) throw rpcError
    }, 'Bank hedging calculation saved — net profit computed.')
  }

  async function recordPartial(e?: FormEvent, fullClose = false) {
    e?.preventDefault()
    if (!selected) return
    await run(async () => {
      const payload = isBank ? bankTranchePayload(bankTranche) : tranchePayload(tranche, isPremium, fullClose)
      const note = isBank ? bankTranche.note.trim() || null : tranche.note.trim() || null
      const { data: newId, error: rpcError } = await supabase.rpc('record_operation_partial_closing', {
        p_operation_id: selected.id,
        p_legs: payload,
        p_note: note,
      })
      if (rpcError) throw rpcError
      if (isBank) {
        setBankTranche((prev) => ({
          ...prev,
          closedBrokerLots: '0',
          capitalUsedUsd: '0',
          buySellProfitUsd: '',
          localCommissionUsd: '0',
          brokerCommissionUsd: '0',
          note: '',
        }))
      } else {
        setTranche((prev) => ({
          ...prev,
          localClosingPriceUsdPerKg: '',
          brokerClosePriceUsdPerOz: '',
          localCommissionUsd: '0',
          brokerCommissionUsd: '0',
          note: '',
        }))
      }
      const rows = await loadDetails(selected.id)
      syncClosingQuantities(selected, rows)
      const [created, opRow] = await Promise.all([
        supabase
          .from('operation_partial_closings')
          .select('id,tranche_number,net_after_commissions_usd,note,details,created_at')
          .eq('id', newId)
          .maybeSingle(),
        supabase.from('operations').select('total_expenses_usd').eq('id', selected.id).maybeSingle(),
      ])
      if (created.data) {
        tranchePdf(created.data as PartialClosing, Number(opRow.data?.total_expenses_usd ?? selected.total_expenses_usd))
      }
    }, fullClose ? 'Full closing recorded — PDF report exported.' : 'Partial closing recorded — PDF report exported.')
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

  function entryPdf(o: Operation) {
    const tl = o.trade_legs
    if (!tl) return
    const isPremiumOp = Boolean(tl.short ?? o.operation_type !== 'local_purchase_comex')
    const ozPer = Number(tl.ozPerLot ?? ozPerLot(o.asset_code))
    const lots = Number(tl.brokerLots ?? 0)
    const u = qtyUnit(o.asset_code)
    const pu = priceUnit(o.asset_code)
    const entryQty = Number(tl.physicalQuantityKg ?? o.quantity_used)
    const localEntry = Number(tl.localEntryPriceUsdPerKg ?? 0)
    const shares = snapshots.reduce((sum, s) => sum + Number(s.eligible_value_usd || 0), 0)

    const sections: PdfSection[] = [
      {
        title: 'Operation record & Phase 1 entry details',
        columns: ['Field', 'Value'],
        rows: [
          ['Operation number', `#${o.operation_number}`],
          ['Operation name', o.title],
          ['Created date', day(o.created_at)],
          ['Start / snapshot date', o.started_at ? day(o.started_at) : '-'],
          ['Strategy', isPremiumOp ? 'Premium (sell local physical / buy broker hedge)' : 'Discount (buy local physical / sell broker hedge)'],
          ['Asset', `${o.asset_code} (physical in ${qtyWord(o.asset_code)})`],
          ['Asset quantity', `${entryQty.toLocaleString('en-US')} ${u}`],
          [isPremiumOp ? 'Local sell entry price' : 'Local buy entry price', `${usd(localEntry)} ${pu}`],
          ['Total operation entry sale / purchase value', `${usd(r2(entryQty * localEntry))} USD (${entryQty.toLocaleString('en-US')} x ${usd(localEntry)})`],
          [isPremiumOp ? 'Broker buy entry price' : 'Broker sell entry price', `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? 0))} USD/oz`],
          ['Broker lot size / hedge', `${lots} lots / ${Number(tl.hedgeOunces ?? r2(lots * ozPer)).toLocaleString('en-US')} oz (${ozPer} oz/lot)`],
          ['Valuation price', `${usd(o.valuation_price_usd)} ${pu}`],
          ['Eligible capital / value', `${Number(o.total_eligible_balance).toLocaleString('en-US')} ${u} / ${usd(shares)} USD`],
          ['Extra expenses so far', `${usd(o.total_expenses_usd)} USD`],
          ['Status', o.status],
        ],
        notes: [
          'Phase 1 entry record. Closing prices, commissions and each investor\'s profit share are exported with every partial or full closing.',
          POLICY_NOTE,
        ],
      },
    ]

    if (snapshots.length) {
      sections.push({
        title: 'Participating investors (according to start snapshot policy)',
        columns: ['Investor', 'Email', 'Eligible capital', 'Valuation USD', 'Eligible value USD', 'Share %'],
        rows: snapshots.map((s) => [
          investorName(s),
          s.profiles?.[0]?.email || '-',
          `${Number(s.eligible_balance).toLocaleString('en-US')} ${s.asset_code}`,
          usd(s.valuation_price_usd),
          usd(s.eligible_value_usd),
          `${(shares > 0 ? (Number(s.eligible_value_usd || 0) / shares) * 100 : 0).toFixed(2)}%`,
        ]),
      })
    } else {
      sections.push({
        title: 'Participating investors',
        columns: ['Notice'],
        rows: [['No eligible investor capital was captured in the start snapshot for this operation.']],
        notes: ['Add investors and approve a deposit in the operation asset before Start & snapshot; profit cannot be allocated without a positive snapshot.'],
      })
    }

    void downloadPdf({
      filename: `dmex-operation-${o.operation_number}-entry.pdf`,
      title: `Operation Entry Record - #${o.operation_number}`,
      subtitle: `DMEX - ${o.title} | Created ${day(o.created_at)}`,
      meta: [
        ['Operation ID', o.id],
        ['Operation number', `#${o.operation_number}`],
        ['Name', o.title],
        ['Created date', day(o.created_at)],
        ['Start date', o.started_at ? day(o.started_at) : '-'],
        ['Strategy', strategyLabel(o.operation_type)],
        ['Asset', o.asset_code],
      ],
      sections,
    })
  }

  function tranchePdf(p: PartialClosing, expenseOverride?: number) {
    if (!selected) return
    const d = p.details || {}
    const isBankTranche = selected.operation_type === 'bank_hedging'
    const isPremiumTranche = d.short != null ? Boolean(d.short) : selected.operation_type !== 'local_purchase_comex'
    const isFull = d.closingType === 'full'
    const expenses = expenseOverride ?? Number(selected.total_expenses_usd)
    const index = partials.findIndex((x) => x.id === p.id)
    const upTo = index >= 0 ? partials.slice(0, index + 1) : [...partials, p]
    const cumulativeGross = r2(upTo.reduce((sum, x) => sum + Number(x.net_after_commissions_usd || 0), 0))
    const entryKg = Number(selected.trade_legs?.physicalQuantityKg ?? selected.quantity_used)
    const entryLots = Number(selected.trade_legs?.brokerLots ?? d.brokerLots ?? 0)
    const closedKg = r2(upTo.reduce((sum, x) => sum + Number(x.details?.closedQuantityKg ?? 0), 0))
    const closedLots = r2(upTo.reduce((sum, x) => sum + Number(x.details?.closedBrokerLots ?? 0), 0))
    const isFinalClosing =
      isFull ||
      (closedKg >= entryKg - 1e-8 && (isBankTranche || closedLots >= entryLots - 1e-8))
    const expenseThisClosingFallback = isFinalClosing ? expenses : 0
    const cumulativeNet = r2(cumulativeGross - expenses)
    const tl = selected.trade_legs || {}
    const ozPer = Number(d.ozPerLot ?? tl.ozPerLot ?? ozPerLot(selected.asset_code))
    const u = qtyUnit(selected.asset_code)
    const pu = priceUnit(selected.asset_code)
    const expenseThisClosing = d.expensesDeductedUsd != null ? Number(d.expensesDeductedUsd) : expenseThisClosingFallback
    const netThisClosing = r2(p.net_after_commissions_usd - expenseThisClosing)
    const totalSale = Number(d.totalOperationSaleUsd ?? r2(entryKg * Number(tl.localEntryPriceUsdPerKg ?? d.localEntryPriceUsdPerKg ?? 0)))

    const sections: PdfSection[] = [
      {
        title: 'Total operation details (through this closing)',
        columns: ['Field', 'Value'],
        rows: [
          ['Operation number / name', `#${selected.operation_number} - ${selected.title}`],
          ['Created date / start date', `${day(selected.created_at)} / ${selected.started_at ? day(selected.started_at) : '-'}`],
          ['Strategy', strategyLabel(selected.operation_type)],
          ['Asset', `${selected.asset_code} (physical in ${qtyWord(selected.asset_code)})`],
          ['Entry asset quantity', `${entryKg.toLocaleString('en-US')} ${u}`],
          ...(isBankTranche
            ? [
                ['Entry broker lots', `${entryLots} lots (${r2(entryLots * ozPer)} oz)`],
              ]
            : [
                [isPremiumTranche ? 'Local sell entry price' : 'Local buy entry price', `${usd(Number(tl.localEntryPriceUsdPerKg ?? d.localEntryPriceUsdPerKg ?? 0))} ${pu}`],
                ['Total operation entry sale / purchase value', `${usd(totalSale)} USD`],
                [isPremiumTranche ? 'Broker buy entry price' : 'Broker sell entry price', `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? d.brokerEntryPriceUsdPerOz ?? 0))} USD/oz`],
                ['Broker lot size / hedge', `${entryLots} lots / ${r2(entryLots * ozPer)} oz (${ozPer} oz/lot)`],
              ]),
          ['Cumulative closed', isBankTranche ? `${closedLots} lots` : `${closedKg.toLocaleString('en-US')} ${u} / ${closedLots} lots`],
          ['Remaining quantity (entry minus closed)', isBankTranche ? `${r2(Math.max(0, entryLots - closedLots))} lots` : `${r2(Math.max(0, entryKg - closedKg)).toLocaleString('en-US')} ${u} / ${r2(Math.max(0, entryLots - closedLots))} lots`],
          ['Total operation extra expenses', `${usd(expenses)} USD`],
          ['Cumulative gross after commissions', `${usd(cumulativeGross)} USD`],
          ['Cumulative net after extra expenses', `${usd(cumulativeNet)} USD`],
        ],
        notes: ['Each partial closing deducts its closed quantity and lots from the operation entry; the remaining quantity is shown above. Operation extra expenses are deducted once from the cumulative result, not from every closing.'],
      },
    ]

    if (isBankTranche) {
      sections.push({
        title: `Bank hedging closing #${p.tranche_number} calculation (global swap)`,
        columns: ['Field', 'Value'],
        rows: [
          ['Broker lots', `${Number(d.closedBrokerLots ?? 0)} (${Number(d.hedgeOunces ?? 0)} oz)`],
          ['Capital used', `${usd(Number(d.capitalUsedUsd ?? 0))} USD`],
          ['Buy/sell profit', `${usd(Number(d.buySellProfitUsd ?? 0))} USD`],
          ['Global swap (regardless of long/short)', `${usd(Number(d.swapUsd ?? 0))} USD`],
          ['Office / local commission', `${usd(Number(d.localCommissionUsd ?? 0))} USD`],
          ['Broker commission', `${usd(Number(d.brokerCommissionUsd ?? 0))} USD`],
          ['Total commissions', `${usd(Number(d.totalCommissionsUsd ?? 0))} USD`],
          ['Net after commissions', `${usd(p.net_after_commissions_usd)} USD`],
          ['Extra expenses deducted this closing', `${usd(expenseThisClosing)} USD`],
          ['Net profit this closing after expenses', `${usd(netThisClosing)} USD`],
          ['Note', p.note || '-'],
        ],
        notes: ['The swap is applied globally regardless of long or short position.', 'Each investor\'s share of this net result was divided and posted to their USD profit ledger.'],
      })
    } else {
      const localEntry = Number(tl.localEntryPriceUsdPerKg ?? d.localEntryPriceUsdPerKg ?? 0)
      const localClose = Number(d.localClosingPriceUsdPerKg ?? 0)
      const brokerEntry = Number(tl.brokerEntryPriceUsdPerOz ?? d.brokerEntryPriceUsdPerOz ?? 0)
      const brokerClose = Number(d.brokerClosePriceUsdPerOz ?? 0)
      const closedQty = Number(d.closedQuantityKg ?? 0)
      const closedLotsHere = Number(d.closedBrokerLots ?? 0)
      const priceDiff = isPremiumTranche ? brokerClose - brokerEntry : brokerEntry - brokerClose
      sections.push({
        title: isFull ? 'Full closing calculation & P&L' : `Partial closing #${p.tranche_number} calculation & P&L`,
        columns: ['Field', 'Value'],
        rows: [
          ['Closed quantity (deducted from entry)', `${closedQty.toLocaleString('en-US')} ${u}`],
          ['Total entry sale / purchase of operation', `${entryKg.toLocaleString('en-US')} x ${usd(localEntry)} = ${usd(totalSale)} USD`],
          [isPremiumTranche ? 'Sale value of closed quantity' : 'Purchase cost of closed quantity', `${closedQty.toLocaleString('en-US')} x ${usd(localEntry)} = ${usd(Number(d.closedEntrySaleUsd ?? r2(closedQty * localEntry)))} USD`],
          [isPremiumTranche ? 'Local buying / closing price' : 'Local selling / closing price', `${usd(localClose)} ${pu}`],
          [isPremiumTranche ? 'Local settlement of closed quantity' : 'Local proceeds of closed quantity', `${closedQty.toLocaleString('en-US')} x ${usd(localClose)} = ${usd(Number(d.closedLocalSettlementUsd ?? r2(closedQty * localClose)))} USD`],
          ['Local physical result', `${usd(Number(d.physicalResultUsd ?? 0))} USD`],
          ['Closed broker lots', `${closedLotsHere} lots (${Number(d.hedgeOunces ?? r2(closedLotsHere * ozPer))} oz)`],
          [
            isPremiumTranche ? 'Broker price difference (close - entry, long hedge)' : 'Broker price difference (entry - close, short hedge)',
            `${usd(isPremiumTranche ? brokerClose : brokerEntry)} - ${usd(isPremiumTranche ? brokerEntry : brokerClose)} = ${priceDiff.toFixed(4)} USD/oz`,
          ],
          ['Broker hedge P/L', `${priceDiff.toFixed(4)} x ${closedLotsHere} lots x ${ozPer} oz/lot = ${usd(Number(d.hedgeResultUsd ?? 0))} USD`],
          ['Gross before commissions', `${usd(Number(d.beforeCommissionsUsd ?? 0))} USD`],
          ['Office / local commission', `${usd(Number(d.localCommissionUsd ?? 0))} USD`],
          ['Broker commission', `${usd(Number(d.brokerCommissionUsd ?? 0))} USD`],
          ['Total commissions', `${usd(Number(d.totalCommissionsUsd ?? 0))} USD`],
          ['Net after commissions', `${usd(p.net_after_commissions_usd)} USD`],
          ['Extra expenses deducted this closing', `${usd(expenseThisClosing)} USD`],
          ['Net profit this closing after expenses', `${usd(netThisClosing)} USD`],
          ['Note', p.note || '-'],
        ],
        notes: ['Calculated from the saved entry prices and the closing data entered for this transaction. Each investor\'s share of this net result was divided and posted to their USD profit ledger.'],
      })
    }

    const postedShares = Array.isArray(d.investorShares) ? (d.investorShares as Record<string, unknown>[]) : []
    let shareRows: (string | number)[][]
    if (postedShares.length) {
      const cumulativeByInvestor = new Map<string, number>()
      for (const tr of upTo) {
        for (const s of (Array.isArray(tr.details?.investorShares) ? tr.details.investorShares : []) as Record<string, unknown>[]) {
          const key = String(s.investorId || '')
          cumulativeByInvestor.set(key, r2((cumulativeByInvestor.get(key) ?? 0) + Number(s.profitUsd ?? 0)))
        }
      }
      shareRows = postedShares.map((s) => [
        String(s.investorName || s.email || s.investorId || '-'),
        String(s.email || '-'),
        `${Number(s.eligibleBalance ?? 0).toLocaleString('en-US')} ${String(s.eligibleAssetCode || selected.asset_code)}`,
        usd(Number(s.eligibleValueUsd ?? 0)),
        `${Number(s.sharePct ?? 0).toFixed(2)}%`,
        usd(Number(s.profitUsd ?? 0)),
        usd(cumulativeByInvestor.get(String(s.investorId ?? '')) ?? Number(s.profitUsd ?? 0)),
      ])
    } else {
      shareRows = snapshots.length
        ? investorShareRows(snapshots, netThisClosing, cumulativeNet)
        : [['No eligible investors in start snapshot', '-', '-', '-', '0.00%', 0, 0]]
    }

    sections.push({
      title: 'Investor profit shares (divided & posted with this closing)',
      columns: INVESTOR_SHARE_COLUMNS,
      rows: shareRows,
      notes: [
        POLICY_NOTE,
        'This closing USD is each investor\'s share of this transaction\'s net profit/loss, already posted to their USD profit ledger; cumulative net USD is the sum of their posted shares across closings.',
        ...(snapshots.length ? [] : ['Add investors and approve a deposit in the operation asset before Start & snapshot to enable profit allocation.']),
      ],
    })

    void downloadPdf({
      filename: `dmex-operation-${selected.operation_number}-${isBankTranche ? 'tranche' : isFull ? 'full-closing' : 'partial-closing'}-${p.tranche_number}.pdf`,
      title: `${isFull ? 'Full Closing Report' : isBankTranche ? `Tranche #${p.tranche_number}` : `Partial Closing Report #${p.tranche_number}`}`,
      subtitle: `DMEX - Operation #${selected.operation_number}: ${selected.title} | Created ${day(selected.created_at)}`,
      meta: [
        ['Operation ID', selected.id],
        ['Operation number', `#${selected.operation_number}`],
        ['Operation name', selected.title],
        ['Created date', day(selected.created_at)],
        ['Start date', selected.started_at ? day(selected.started_at) : '-'],
        ['Tranche ID', p.id],
        ['Recorded', new Date(p.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })],
        ['Strategy', strategyLabel(selected.operation_type)],
        ['Asset', selected.asset_code],
        ['Closing type', isBankTranche ? 'Tranche' : isFull ? 'Full closing' : 'Partial closing'],
      ],
      sections,
    })
  }

  function operationPdf(o: Operation) {
    const sections: PdfSection[] = []
    const u = qtyUnit(o.asset_code)
    const meta: [string, string][] = [
      ['Operation ID', o.id],
      ['Operation number', `#${o.operation_number}`],
      ['Name', o.title],
      ['Created date', day(o.created_at)],
      ['Status', o.status],
      ['Strategy', strategyLabel(o.operation_type)],
      ['Asset / quantity', `${o.asset_code} ${Number(o.quantity_used).toLocaleString()} ${u}`],
      ['Valuation price', `${usd(o.valuation_price_usd)} ${priceUnit(o.asset_code)}`],
      ['Eligible capital', `${Number(o.total_eligible_balance).toLocaleString()} ${o.asset_code}`],
      ['Extra expenses', `${usd(o.total_expenses_usd)} USD`],
      ['Gross result (after commissions)', o.gross_result_usd == null ? '-' : `${usd(o.gross_result_usd)} USD`],
      ['Net result (after expenses)', o.net_result_usd == null ? '-' : `${usd(o.net_result_usd)} USD`],
      ['Started / closed', `${o.started_at ? day(o.started_at) : '-'} / ${o.closed_at ? day(o.closed_at) : '-'}`],
    ]

    const tl = o.trade_legs
    if (tl) {
      const isPremiumOp = Boolean(tl.short ?? o.operation_type !== 'local_purchase_comex')
      const ozPer = Number(tl.ozPerLot ?? ozPerLot(o.asset_code))
      const rows: (string | number)[][] = [
        ['Strategy', isPremiumOp ? 'Premium (sell local / buy hedge)' : 'Discount (buy local / sell hedge)'],
        ['Physical quantity', `${Number(tl.physicalQuantityKg ?? 0).toLocaleString('en-US')} ${u}`],
        [isPremiumOp ? 'Local selling / entry price' : 'Local buying / entry price', `${usd(Number(tl.localEntryPriceUsdPerKg ?? 0))} ${priceUnit(o.asset_code)}`],
        ['Broker lots / ounces', `${Number(tl.brokerLots ?? 0)} lots / ${Number(tl.hedgeOunces ?? 0)} oz (${ozPer} oz/lot)`],
        [isPremiumOp ? 'Broker buying / entry price' : 'Broker selling / entry price', `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? 0))} USD/oz`],
      ]
      sections.push({
        title: 'Premium / Discount entry data (Phase 1)',
        columns: ['Field', 'Value'],
        rows,
        notes: ['Closing prices, closed quantities, commissions and P&L are recorded with each partial or full closing below.'],
      })
    }

    const bh = o.bank_hedging_details
    if (bh) {
      sections.push({
        title: 'Bank hedging calculation (two brokers / global swap)',
        columns: ['Field', 'Value'],
        rows: [
          ['Free-swap broker', String(bh.freeSwapBroker || '-')],
          ['Swap-paying broker', String(bh.swapBroker || '-')],
          ['Buy / sell profit', `${usd(Number(bh.buySellProfitUsd ?? 0))} USD`],
          ['Capital used', `${usd(Number(bh.capitalUsedUsd ?? 0))} USD`],
          ['Broker lots / ounces', `${Number(bh.brokerLots ?? 0)} lots / ${Number(bh.hedgeOunces ?? 0)} oz (${Number(bh.ozPerLot ?? ozPerLot(o.asset_code))} oz/lot)`],
          ['Global swap (regardless of long/short)', `${usd(Number(bh.swapUsd ?? 0))} USD`],
          ['Office / local commission', `${usd(Number(bh.localCommissionUsd ?? 0))} USD`],
          ['Broker commission', `${usd(Number(bh.brokerCommissionUsd ?? 0))} USD`],
          ['Net profit', `${usd(Number(bh.netProfitUsd ?? 0))} USD`],
        ],
        notes: ['The swap is applied globally by the swap broker regardless of whether the position is long or short; the free-swap broker applies no swap.'],
      })
    }

    const jew = o.jewelry_details
    if (jew) {
      sections.push({
        title: 'Jewelry manufacture details',
        columns: ['Field', 'Value'],
        rows: Object.entries(jew).map(([k, v]) => [k.replaceAll(/([A-Z])/g, ' $1'), String(v ?? '-')]),
      })
    }

    if (expenses.length) {
      sections.push({
        title: 'Extra expenses',
        columns: ['Description', 'Amount', 'Asset', 'USD valuation'],
        rows: expenses.map((x) => [x.description, String(x.amount), x.asset_code, usd(x.usd_valuation)]),
      })
    }

    const isBankOperation = o.operation_type === 'bank_hedging'
    if (partials.length) {
      sections.push({
        title: 'Partial closing tranches',
        columns: trancheColumns(isBankOperation, o.asset_code),
        rows: partials.map((p) => trancheRow(p, isBankOperation)),
      })
    }

    if (snapshots.length) {
      const finalNet = o.net_result_usd ?? 0
      sections.push({
        title: 'Investor profit shares (according to start snapshot policy)',
        columns: INVESTOR_SHARE_COLUMNS,
        rows: investorShareRows(snapshots, finalNet, finalNet),
        notes: [POLICY_NOTE],
      })
    }

    if (allocations.length) {
      sections.push({
        title: 'Profit / loss allocations',
        columns: ['Investor', 'Eligible', 'Profit / loss USD', 'Status'],
        rows: allocations.map((a) => [
          a.profiles?.[0]?.full_name || a.profiles?.[0]?.email || a.investor_id,
          `${a.eligible_balance} ${a.eligible_asset_code}`,
          usd(a.profit_usd),
          a.status,
        ]),
      })
    }

    void downloadPdf({
      filename: `dmex-operation-${o.operation_number}.pdf`,
      title: `Operation #${o.operation_number} - ${o.title}`,
      subtitle: 'DMEX - Complete transaction statement',
      meta,
      sections,
    })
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
        <h1 className="text-3xl font-bold text-[#d4b46a]">Operations</h1>
        <p className="mt-2 text-slate-400">
          Two steps only: <strong className="text-slate-200">Step 1</strong> records the operation and its entry details (name,
          generated number, date, metal, quantity, local and broker entry prices, lot size, investors) and exports the entry PDF;{' '}
          <strong className="text-slate-200">Step 2</strong> closes partially or entirely with full closing details, exact P&amp;L,
          automatic investor profit posting and a PDF for every closing.
        </p>
        {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
        {message && <p className="mt-5 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{message}</p>}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWizardStep(1)}
            className={wizardStep === 1 ? btn : secondaryBtn}
          >
            1 · Record operation &amp; details
          </button>
          <button
            type="button"
            onClick={() => setWizardStep(2)}
            className={wizardStep === 2 ? btn : secondaryBtn}
          >
            2 · Partial / full closing
          </button>
          <button
            type="button"
            onClick={() => setShowMoreTools((v) => !v)}
            className="ml-auto rounded-lg border border-slate-600 px-4 py-2.5 text-sm text-slate-300"
          >
            {showMoreTools ? 'Hide' : 'Show'} more tools
          </button>
        </div>

        {wizardStep === 1 && (
          <section className={`${panel} mt-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-[#d4b46a]">Step 1 — Record the operation &amp; entry details</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Premium: sell local physical + buy broker long hedge. Discount: buy local physical + sell broker short hedge.
                  Recording snapshots each active investor&apos;s eligible capital in this metal, locks the entry prices, and exports the
                  entry PDF with the operation number, name, date, entry details and investor names.
                </p>
              </div>
              <div className="rounded-lg bg-[#071426] px-4 py-2 text-right text-xs">
                <p className="text-slate-400">Auto-generated on save</p>
                <p className="text-sm font-semibold text-[#d4b46a]">#{nextOperationNumber} · {day(new Date())}</p>
              </div>
            </div>

            <form onSubmit={recordOperationAndEntry} className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <label className={label}>Operation name</label>
                <input
                  className={field}
                  placeholder="e.g. Silver premium December"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={label}>Strategy</label>
                <select
                  className={field}
                  value={operationType}
                  onChange={(e) => {
                    setOperationType(e.target.value)
                    setLegs((prev) => ({ ...prev, short: e.target.value !== 'local_purchase_comex' }))
                  }}
                >
                  <option value="local_sale_comex">Premium — sell physical / buy hedge</option>
                  <option value="local_purchase_comex">Discount — buy physical / sell hedge</option>
                </select>
              </div>
              <div>
                <label className={label}>Metal</label>
                <select className={field} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
                  <option value="XAG">Silver (XAG) — kg / USD/kg</option>
                  <option value="XAU">Gold (XAU) — grams / USD/g</option>
                </select>
              </div>
              <div>
                <label className={label}>Physical quantity ({qtyWord(assetCode)})</label>
                <input
                  className={field}
                  type="number"
                  min="0.000001"
                  step="any"
                  value={legs.physicalQuantityKg}
                  onChange={(e) => setLegs({ ...legs, physicalQuantityKg: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={label}>
                  {operationType === 'local_sale_comex' ? 'Local sell entry price' : 'Local buy entry price'} ({priceUnit(assetCode)})
                </label>
                <input
                  className={field}
                  type="number"
                  min="0.000001"
                  step="any"
                  value={legs.localEntryPriceUsdPerKg}
                  onChange={(e) => setLegs({ ...legs, localEntryPriceUsdPerKg: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={label}>Broker lot size ({assetCode === 'XAU' ? 'min 0.001' : 'min 0.01'})</label>
                <input
                  className={field}
                  type="number"
                  min={lotStep(assetCode)}
                  step="any"
                  value={legs.brokerLots}
                  onChange={(e) => setLegs({ ...legs, brokerLots: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={label}>
                  {operationType === 'local_sale_comex' ? 'Broker buy entry price' : 'Broker sell entry price'} (USD/oz)
                </label>
                <input
                  className={field}
                  type="number"
                  min="0"
                  step="any"
                  value={legs.brokerEntryPriceUsdPerOz}
                  onChange={(e) => setLegs({ ...legs, brokerEntryPriceUsdPerOz: e.target.value })}
                  required
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label className={label}>Description (optional)</label>
                <textarea
                  className={field}
                  placeholder="Notes about this operation"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-4">
                <p className="text-xs text-slate-400">
                  Tip: lot size 0.2 is accepted directly.
                </p>
                <button className={btn} disabled={busy || !activeAssets.some((a) => a.code === assetCode)}>
                  Record operation &amp; entry → Step 2
                </button>
              </div>
            </form>

            <div className="mt-4 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
              <div>
                <span className="text-slate-400">Broker hedge size</span>
                <p className="text-sm font-semibold tabular-nums">
                  {num(legs.brokerLots)} lots ({entryOunces.toLocaleString('en-US')} oz)
                </p>
              </div>
              <div>
                <span className="text-slate-400">Equivalent metal weight</span>
                <p className="text-sm font-semibold tabular-nums">{r2(entryOunces / 32.1507466)} kg</p>
              </div>
              <div>
                <span className="text-slate-400">What gets recorded</span>
                <p className="text-sm font-semibold text-emerald-400">Entry locked + investor snapshot + entry PDF</p>
              </div>
            </div>
          </section>
        )}

        {wizardStep === 1 && (
          <section className={`${panel} mt-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-[#d4b46a]">Continue with an existing operation</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Active operations are shown here. Closed operations stay in the archive (use the filter to find and open them).
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {(['active', 'closed', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setOpStatusFilter(f)}
                    className={opStatusFilter === f ? btn : secondaryBtn}
                  >
                    {f === 'active' ? 'Active' : f === 'closed' ? 'Archive (closed)' : 'All'}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3">
              <input
                className={field}
                placeholder="Search by operation number, name, metal, type, status..."
                value={opQuery}
                onChange={(e) => setOpQuery(e.target.value)}
              />
            </div>
            <div className="mt-4 grid gap-2 md:grid-cols-2">
              {filteredOperations.map((o) => (
                <div
                  key={o.id}
                  className={`flex items-start justify-between gap-3 rounded-lg border p-4 ${selectedId === o.id ? 'border-[#d4b46a] bg-[#17314d]' : 'border-slate-700 bg-[#071426]'}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      selectOperation(o)
                      setWizardStep(2)
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">#{o.operation_number} - {o.title}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${o.status === 'closed' ? 'bg-slate-700 text-slate-200' : 'bg-emerald-500/15 text-emerald-300'}`}>
                        {o.status}
                      </span>
                    </div>
                    <span className="mt-1 block text-sm text-slate-400">
                      {o.asset_code} &middot; {strategyLabel(o.operation_type)} &middot; {day(o.created_at)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => operationPdf(o)}
                    className="rounded border border-[#c5a45e]/40 px-2.5 py-1 text-xs text-[#d4b46a]"
                  >
                    PDF
                  </button>
                </div>
              ))}
              {!filteredOperations.length && (
                <p className="text-slate-400">
                  {opQuery.trim() ? 'No operations match this search/filter.' : opStatusFilter === 'closed' ? 'No closed operations in the archive yet.' : 'No active operations — record a new one in Step 1, or open the archive.'}
                </p>
              )}
            </div>
          </section>
        )}

        {wizardStep === 2 && !selected && (
          <section className={`${panel} mt-5`}>
            <h2 className="text-xl font-semibold text-[#d4b46a]">No operation selected</h2>
            <p className="mt-2 text-sm text-slate-400">Record a new operation in Step 1, or pick one (search and filter work, including the archive).</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={() => setWizardStep(1)}>Go to Step 1</button>
              {(['active', 'closed', 'all'] as const).map((f) => (
                <button key={f} type="button" onClick={() => setOpStatusFilter(f)} className={opStatusFilter === f ? btn : secondaryBtn}>
                  {f === 'active' ? 'Active' : f === 'closed' ? 'Archive (closed)' : 'All'}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <input className={field} placeholder="Search by number, name, metal, type..." value={opQuery} onChange={(e) => setOpQuery(e.target.value)} />
            </div>
            <div className="mt-4 grid gap-2 md:grid-cols-2">
              {filteredOperations.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => selectOperation(o)}
                  className="rounded-lg border border-slate-700 bg-[#071426] p-4 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">#{o.operation_number} - {o.title}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${o.status === 'closed' ? 'bg-slate-700 text-slate-200' : 'bg-emerald-500/15 text-emerald-300'}`}>
                      {o.status}
                    </span>
                  </div>
                  <span className="mt-1 block text-sm text-slate-400">{o.asset_code} &middot; {strategyLabel(o.operation_type)} &middot; {day(o.created_at)}</span>
                </button>
              ))}
              {!filteredOperations.length && <p className="text-slate-400">No operations match this search/filter.</p>}
            </div>
          </section>
        )}

        {wizardStep === 2 && selected && (
          <section className={`${panel} mt-5 space-y-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700 pb-4">
              <div>
                <h2 className="text-2xl font-semibold">{selected.title}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  #{selected.operation_number} &middot; Created {day(selected.created_at)} &middot; {selected.asset_code} &middot;{' '}
                  <span className="text-[#d4b46a]">{strategyLabel(selected.operation_type)}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-[#c5a45e]/40 px-3 py-1 text-sm capitalize">{selected.status}</span>
                {entrySaved && <button type="button" className={secondaryBtn} onClick={() => entryPdf(selected)}>Entry PDF</button>}
                <button type="button" className={secondaryBtn} onClick={() => operationPdf(selected)}>Transaction PDF</button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Eligible capital</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{Number(selected.total_eligible_balance).toLocaleString()} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Closed quantity</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{closedKg.toLocaleString('en-US')} / {baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Remaining quantity</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[#d4b46a]">{remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)}</p>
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

            {snapshots.length === 0 && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                No investor capital was captured in the start snapshot for this operation. Add investors and approve a deposit
                in <strong>{selected.asset_code}</strong> capital first, then record a new operation in Step 1 so profit can be divided.
              </div>
            )}

            {!['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                This operation is <strong>{selected.status}</strong>. Use &quot;Show more tools&quot; to start it or edit its Step 1 entry.
              </div>
            )}

            {entrySaved && (
              <div className="rounded-lg bg-[#071426] p-3 text-xs text-slate-300">
                <span className="text-[#d4b46a]">Step 1 entry (locked):</span>{' '}
                {isPremium ? 'local sell' : 'local buy'} {usd(Number(selected.trade_legs?.localEntryPriceUsdPerKg ?? 0))} {priceUnit(selected.asset_code)},
                {' '}{isPremium ? 'broker buy' : 'broker sell'} {usd(Number(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? 0))} USD/oz,
                {' '}{baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {baseLots} lots ({r2(baseLots * ozPerLot(selected.asset_code))} oz)
              </div>
            )}

            {editable && !isBank && !isJewelry && ['active', 'closing'].includes(selected.status) && entrySaved && (
              <div className="rounded-lg border border-[#c5a45e]/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">Step 2 — Partial or full closing</h3>
                    <p className="text-xs text-slate-400">
                      Record each partial closing or close the entire remaining position. Closed quantity and lots are deducted
                      automatically; net P&amp;L is divided among the investors and posted immediately, with a PDF for every closing.
                    </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-300">
                    <p>Closed: {closedKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {closedLots} lots</p>
                    <p>Remaining: {remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {remainingLots} lots</p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCloseMode('partial')}
                    className={closeMode === 'partial' ? btn : secondaryBtn}
                  >
                    Partial closing
                  </button>
                  <button
                    type="button"
                    onClick={() => setCloseMode('full')}
                    className={closeMode === 'full' ? btn : secondaryBtn}
                  >
                    Close entire remaining position
                  </button>
                </div>

                <form onSubmit={(e) => recordPartial(e, closeMode === 'full')} className="mt-3 grid gap-3 sm:grid-cols-3">
                  {closeMode === 'partial' ? (
                    <>
                      <div>
                        <label className={label}>Closed quantity this closing ({qtyWord(selected.asset_code)}, default remaining)</label>
                        <input className={field} type="number" min="0.000001" step="any" value={tranche.closedQuantityKg} onChange={(e) => setTranche({ ...tranche, closedQuantityKg: e.target.value })} required />
                      </div>
                      <div>
                        <label className={label}>Closed broker lots</label>
                        <input className={field} type="number" min={lotStep(selected.asset_code)} step="any" value={tranche.closedBrokerLots} onChange={(e) => setTranche({ ...tranche, closedBrokerLots: e.target.value })} />
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg bg-[#071426] p-3 text-xs sm:col-span-3">
                      <span className="text-[#d4b46a]">Closing all remaining position:</span>{' '}
                      <strong className="tabular-nums">{remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {remainingLots} lots</strong>
                      . Extra expenses are deducted once on this final closing.
                    </div>
                  )}
                  <div>
                    <label className={label}>{isPremium ? 'Local buy / closing price' : 'Local sell / closing price'} ({priceUnit(selected.asset_code)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder="Enter at closing" value={tranche.localClosingPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Broker sell / closing price' : 'Broker buy / closing price'} (USD/oz)</label>
                    <input className={field} type="number" min="0" step="any" placeholder="Enter at closing" value={tranche.brokerClosePriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerClosePriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Office / local commission this closing (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localCommissionUsd} onChange={(e) => setTranche({ ...tranche, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker commission this closing (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerCommissionUsd} onChange={(e) => setTranche({ ...tranche, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={label}>Note (optional)</label>
                    <input className={field} placeholder={`e.g. first ${selected.asset_code === 'XAU' ? '100 grams' : '30 kg'} exit`} value={tranche.note} onChange={(e) => setTranche({ ...tranche, note: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
                    <button className={btn} disabled={busy || remainingKg <= 0}>
                      {closeMode === 'full'
                        ? `Close entire remaining & export PDF (closing #${partials.length + 1})`
                        : `Record partial closing #${partials.length + 1} & export PDF`}
                    </button>
                    {closeMode === 'partial' && (
                      <button
                        type="button"
                        className={secondaryBtn}
                        disabled={busy}
                        onClick={() => setCloseMode('full')}
                      >
                        Close entire remaining instead
                      </button>
                    )}
                  </div>
                </form>

                <Breakdown
                  calc={tranchePreview}
                  expenses={Number(selected.total_expenses_usd)}
                  short={isPremium}
                  entryQty={Number(selected.trade_legs?.physicalQuantityKg ?? legs.physicalQuantityKg ?? 0)}
                  closedQty={closeMode === 'full' ? remainingKg : num(tranche.closedQuantityKg)}
                  localEntry={num(String(selected.trade_legs?.localEntryPriceUsdPerKg ?? legs.localEntryPriceUsdPerKg))}
                  localClose={num(tranche.localClosingPriceUsdPerKg)}
                  brokerEntry={num(String(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? legs.brokerEntryPriceUsdPerOz))}
                  brokerClose={num(tranche.brokerClosePriceUsdPerOz)}
                  lots={closeMode === 'full' ? remainingLots : num(tranche.closedBrokerLots)}
                  finalClosing={closeMode === 'full' || (remainingKg > 0 && num(tranche.closedQuantityKg) >= remainingKg - 1e-6)}
                  snapshots={snapshots}
                />
              </div>
            )}

            {partials.length > 0 && (
              <div>
                <h3 className="font-semibold text-[#d4b46a]">Closing records ({partials.length})</h3>
                <p className="mt-1 text-xs text-slate-400">Each closing&apos;s net P&amp;L share was posted to investors; open its PDF for the full breakdown and per-investor shares.</p>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="text-slate-400">
                      <tr>
                        {trancheColumns(isBank, selected.asset_code).map((c) => <th key={c} className="p-2">{c}</th>)}
                        <th className="p-2">PDF</th>
                      </tr>
                    </thead>
                    <tbody>
                      {partials.map((p) => {
                        const netIndex = isBank ? 6 : 7
                        return (
                          <tr key={p.id} className="border-t border-slate-700">
                            {trancheRow(p, isBank).map((cell, i) => (
                              <td key={i} className={`p-2 ${i === netIndex ? (p.net_after_commissions_usd >= 0 ? 'tabular-nums text-green-400' : 'tabular-nums text-red-400') : i === netIndex + 1 ? 'text-slate-400' : 'tabular-nums'}`}>
                                {cell}
                              </td>
                            ))}
                            <td className="p-2">
                              <button type="button" onClick={() => tranchePdf(p)} className="rounded border border-[#c5a45e]/40 px-2 py-1 text-xs text-[#d4b46a]">PDF</button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {['active', 'closing'].includes(selected.status) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 p-4">
                <div>
                  <h3 className="font-semibold text-[#d4b46a]">Finish operation</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Marks the operation closed and captures any extra expenses added after the last closing (investor shares were already posted at each closing).
                  </p>
                </div>
                <button className={btn} disabled={busy} onClick={closeOperation}>
                  Close &amp; finalize allocations
                </button>
              </div>
            )}
          </section>
        )}

        {showMoreTools && (
          <>
            <section className={`${panel} mt-6`}>
              <h2 className="text-xl font-semibold text-[#d4b46a]">Other operation types &amp; draft creation</h2>
              <p className="mt-1 text-xs text-slate-400">
                For bank hedging (two brokers, global swap), jewelry manufacture, or creating a draft before Step 1.
                Premium / Discount operations are recorded directly in Step 1 above.
              </p>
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
                  <input className={field} type="number" min="0.000001" step="any" placeholder={`Quantity (${qtyUnit(assetCode)})`} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                </div>
                <input className={field} type="number" min="0.000001" step="any" placeholder={`Valuation price ${priceUnit(assetCode)}`} value={valuationPrice} onChange={(e) => setValuationPrice(e.target.value)} required />
                <input className={field} placeholder="Valuation basis" value={valuationBasis} onChange={(e) => setValuationBasis(e.target.value)} />
                <button className={`${btn} md:col-span-2`} disabled={busy || !activeAssets.length}>Create draft</button>
              </form>
              <p className="mt-2 text-xs text-slate-500">
                Starting an operation snapshots eligible capital of active investors in the selected asset. Later deposits do not join that operation.
              </p>
            </section>

            <section className={`${panel} mt-6`}>
              <h2 className="text-xl font-semibold text-[#d4b46a]">All operations</h2>
              <div className="mt-4 grid gap-2 md:grid-cols-2">
                {operations.map((o) => (
                  <div
                    key={o.id}
                    className={`flex items-start justify-between gap-3 rounded-lg border p-4 ${selectedId === o.id ? 'border-[#d4b46a] bg-[#17314d]' : 'border-slate-700 bg-[#071426]'}`}
                  >
                    <button type="button" onClick={() => selectOperation(o)} className="min-w-0 flex-1 text-left">
                      <span className="font-semibold">#{o.operation_number} - {o.title}</span>
                      <span className="mt-1 block text-sm text-slate-400">
                        {o.asset_code} &middot; {o.operation_type.replaceAll('_', ' ')} &middot; {o.status}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => operationPdf(o)}
                      className="rounded border border-[#c5a45e]/40 px-2.5 py-1 text-xs text-[#d4b46a]"
                    >
                      PDF
                    </button>
                  </div>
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
                  <span className="text-[#d4b46a]">{strategyLabel(selected.operation_type)}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-[#c5a45e]/40 px-3 py-1 text-sm capitalize">{selected.status}</span>
                {entrySaved && <button className={secondaryBtn} onClick={() => entryPdf(selected)}>Export entry PDF</button>}
                <button className={secondaryBtn} onClick={() => operationPdf(selected)}>Export transaction PDF</button>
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

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Eligible capital</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{Number(selected.total_eligible_balance).toLocaleString()} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Closed quantity</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{closedKg} / {baseKg} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">Remaining quantity</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[#d4b46a]">{remainingKg} {qtyUnit(selected.asset_code)}</p>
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

            {snapshots.length === 0 && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                No investor capital was captured in the start snapshot for this operation. Add investors and approve a deposit
                in <strong>{selected.asset_code}</strong> capital first, then start a new operation so profit can be allocated at closing.
              </div>
            )}

            {editable && !isBank && !isJewelry && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">
                      Step 1 — Entry data ({isPremium ? 'Premium: sell local physical, buy broker hedge' : 'Discount: buy local physical, sell broker hedge'})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Record the local {isPremium ? 'sell' : 'buy'} entry price, broker {isPremium ? 'buy' : 'sell'} entry price,
                      asset quantity and broker lot size when the position opens. Saving exports an entry record PDF with the
                      operation number, name, date and participating investors; closing prices, commissions and profit shares
                      are exported with each partial or full closing below.
                    </p>
                  </div>
                  {entryLocked && <span className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-300">Entry locked (closings recorded)</span>}
                </div>
                <form onSubmit={saveTradeLegs} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className={label}>{selected?.asset_code === 'XAU' ? 'Gold quantity (grams)' : `Asset quantity (${qtyWord(selected?.asset_code || assetCode)})`}</label>
                    <input className={field} type="number" min="0.000001" step="any" value={legs.physicalQuantityKg} onChange={(e) => setLegs({ ...legs, physicalQuantityKg: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Local sell entry price' : 'Local buy entry price'} ({priceUnit(selected?.asset_code || assetCode)})</label>
                    <input className={field} type="number" min="0" step="any" value={legs.localEntryPriceUsdPerKg} onChange={(e) => setLegs({ ...legs, localEntryPriceUsdPerKg: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>Broker lot size</label>
                    <input className={field} type="number" min={lotStep(selected?.asset_code || assetCode)} step="any" value={legs.brokerLots} onChange={(e) => setLegs({ ...legs, brokerLots: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Broker buy entry price (USD/oz)' : 'Broker sell entry price (USD/oz)'}</label>
                    <input className={field} type="number" min="0" step="any" value={legs.brokerEntryPriceUsdPerOz} onChange={(e) => setLegs({ ...legs, brokerEntryPriceUsdPerOz: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div className="flex items-end lg:col-span-4">
                    <button className={btn} disabled={busy || entryLocked}>{entrySaved ? 'Update entry data' : 'Save entry data'}</button>
                  </div>
                </form>
                <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-400">Broker hedge size</span>
                    <p className="text-sm font-semibold tabular-nums">{num(legs.brokerLots)} lots ({entryOunces.toLocaleString('en-US')} oz)</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Equivalent weight</span>
                    <p className="text-sm font-semibold tabular-nums">{r2(entryOunces / 32.1507466)} kg</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Entry status</span>
                    <p className={`text-sm font-semibold ${entrySaved ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {entrySaved ? 'Saved — ready for closing' : 'Not saved yet'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {editable && isBank && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">Bank hedging calculation — two brokers, global swap</h3>
                    <p className="text-xs text-slate-400">
                      Broker A gives free swap (no swap applied); Broker B gives/pays the swap globally regardless of whether the position is long or short.
                      Capital used is recorded for reference; net profit = buy/sell profit + global swap - commissions.
                    </p>
                  </div>
                </div>
                <form onSubmit={saveBankHedging} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>Free-swap broker</label>
                    <input className={field} placeholder="e.g. Bank A (free swap)" value={bank.freeSwapBroker} onChange={(e) => setBank({ ...bank, freeSwapBroker: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Swap broker (gives / pays global swap)</label>
                    <input className={field} placeholder="e.g. Bank B (swap)" value={bank.swapBroker} onChange={(e) => setBank({ ...bank, swapBroker: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker lots</label>
                    <input className={field} type="number" min={lotStep(selected?.asset_code || assetCode)} step="any" value={bank.brokerLots} onChange={(e) => setBank({ ...bank, brokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Buy / sell profit (USD, signed)</label>
                    <input className={field} type="number" step="any" value={bank.buySellProfitUsd} onChange={(e) => setBank({ ...bank, buySellProfitUsd: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Capital used (USD, informational)</label>
                    <input className={field} type="number" min="0" step="any" value={bank.capitalUsedUsd} onChange={(e) => setBank({ ...bank, capitalUsedUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Global swap (USD, + received / - paid)</label>
                    <input className={field} type="number" step="any" value={bank.swapUsd} onChange={(e) => setBank({ ...bank, swapUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Office / local commission (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={bank.localCommissionUsd} onChange={(e) => setBank({ ...bank, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker commission (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={bank.brokerCommissionUsd} onChange={(e) => setBank({ ...bank, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="flex items-end">
                    <button className={`${btn} w-full`} disabled={busy}>Save bank hedging</button>
                  </div>
                </form>
                <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <span className="text-slate-400">Hedge size</span>
                    <p className="text-sm font-semibold tabular-nums">{bankPreview.ounces} oz</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Buy/sell + global swap</span>
                    <p className="text-sm font-semibold tabular-nums">{usd(bankPreview.beforeCommissions)} USD</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Commissions</span>
                    <p className="text-sm font-semibold tabular-nums">{usd(bankPreview.commissions)} USD</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Net profit (before extra expenses)</span>
                    <p className={`text-sm font-semibold tabular-nums ${bankPreview.netProfit - Number(selected.total_expenses_usd) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {usd(bankPreview.netProfit - Number(selected.total_expenses_usd))} USD
                    </p>
                  </div>
                </div>
                {selected.bank_hedging_details?.netProfitUsd != null && (
                  <p className="mt-2 text-xs text-slate-400">
                    Saved: free-swap broker <span className="text-white">{String(selected.bank_hedging_details.freeSwapBroker || '-')}</span>,
                    swap broker <span className="text-white">{String(selected.bank_hedging_details.swapBroker || '-')}</span>,
                    buy/sell {usd(Number(selected.bank_hedging_details.buySellProfitUsd ?? 0))} +
                    swap {usd(Number(selected.bank_hedging_details.swapUsd ?? 0))} -
                    commissions {usd(Number(selected.bank_hedging_details.totalCommissionsUsd ?? 0))} =
                    <span className="text-[#d4b46a]"> {usd(Number(selected.bank_hedging_details.netProfitUsd))} USD net profit</span>
                    {' '}(capital used {usd(Number(selected.bank_hedging_details.capitalUsedUsd ?? 0))} USD,{' '}
                    {Number(selected.bank_hedging_details.hedgeOunces ?? 0)} oz)
                  </p>
                )}
              </div>
            )}

            {editable && isBank && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-[#c5a45e]/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">
                      Step 2 — Closing tranches (up to 20)
                    </h3>
                    <p className="text-xs text-slate-400">
                      {isBank
                        ? 'Each bank hedging tranche records its own closed lots, capital used, buy/sell profit, global swap and commissions, and exports a PDF.'
                        : 'Enter the closing prices, closed quantity/lots and commissions. Saved entry prices are used automatically; closed quantity is deducted from the remaining operation quantity, P&L is divided and posted to each investor, and a PDF report is exported for every closing.'}
                    </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-300">
                    <p>Closed: {isBank ? `${closedLots} lots` : `${closedKg.toLocaleString('en-US')} ${qtyUnit(selected.asset_code)} / ${closedLots} lots`}</p>
                    <p>Remaining: {isBank ? `${remainingLots} lots` : `${remainingKg.toLocaleString('en-US')} ${qtyUnit(selected.asset_code)} / ${remainingLots} lots`}</p>
                  </div>
                </div>
                {!isBank && entrySaved && (
                  <div className="mt-3 rounded-lg bg-[#071426] p-3 text-xs text-slate-300">
                    <span className="text-[#d4b46a]">Saved entry:</span>{' '}
                    {isPremium ? 'local sell' : 'local buy'} {usd(Number(selected.trade_legs?.localEntryPriceUsdPerKg ?? 0))} {priceUnit(selected.asset_code)},
                    {' '}{isPremium ? 'broker buy' : 'broker sell'} {usd(Number(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? 0))} USD/oz,
                    {' '}{baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {baseLots} lots
                  </div>
                )}
                {!isBank && !entrySaved && (
                  <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    Step 1 entry data is not saved yet. Click <strong>Save entry data</strong> in Step 1 above to unlock recording closings.
                    The live calculation below previews results using the entry values currently typed in Step 1.
                  </div>
                )}
                {isBank ? (
                  <form onSubmit={(e) => recordPartial(e, false)} className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className={label}>Closed broker lots</label>
                      <input className={field} type="number" min={lotStep(selected?.asset_code || assetCode)} step="any" value={bankTranche.closedBrokerLots} onChange={(e) => setBankTranche({ ...bankTranche, closedBrokerLots: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>Capital used this tranche (USD)</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.capitalUsedUsd} onChange={(e) => setBankTranche({ ...bankTranche, capitalUsedUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>Buy / sell profit this tranche (USD, signed)</label>
                      <input className={field} type="number" step="any" value={bankTranche.buySellProfitUsd} onChange={(e) => setBankTranche({ ...bankTranche, buySellProfitUsd: e.target.value })} required />
                    </div>
                    <div>
                      <label className={label}>Global swap (USD, + received / - paid)</label>
                      <input className={field} type="number" step="any" value={bankTranche.swapUsd} onChange={(e) => setBankTranche({ ...bankTranche, swapUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>Office / local commission (USD)</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.localCommissionUsd} onChange={(e) => setBankTranche({ ...bankTranche, localCommissionUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>Broker commission (USD)</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.brokerCommissionUsd} onChange={(e) => setBankTranche({ ...bankTranche, brokerCommissionUsd: e.target.value })} />
                    </div>
                    <div className="sm:col-span-3">
                      <label className={label}>Note (optional)</label>
                      <input className={field} placeholder="e.g. first tranche with swap broker B" value={bankTranche.note} onChange={(e) => setBankTranche({ ...bankTranche, note: e.target.value })} />
                    </div>
                    <div className="sm:col-span-3">
                      <button className={btn} disabled={busy}>Record tranche #{partials.length + 1} &amp; export PDF</button>
                    </div>
                  </form>
                ) : (
                <form onSubmit={(e) => recordPartial(e, false)} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>Closed quantity this closing ({qtyWord(selected.asset_code)}, default remaining)</label>
                    <input className={field} type="number" min="0.000001" step="any" value={tranche.closedQuantityKg} onChange={(e) => setTranche({ ...tranche, closedQuantityKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Closed broker lots</label>
                    <input className={field} type="number" min={lotStep(selected?.asset_code || assetCode)} step="any" value={tranche.closedBrokerLots} onChange={(e) => setTranche({ ...tranche, closedBrokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Local buy / closing price' : 'Local sell / closing price'} ({priceUnit(selected.asset_code)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder="Enter at closing" value={tranche.localClosingPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? 'Broker sell / closing price (USD/oz)' : 'Broker buy / closing price (USD/oz)'}</label>
                    <input className={field} type="number" min="0" step="any" placeholder="Enter at closing" value={tranche.brokerClosePriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerClosePriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>Office / local commission this closing (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localCommissionUsd} onChange={(e) => setTranche({ ...tranche, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>Broker commission this closing (USD)</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerCommissionUsd} onChange={(e) => setTranche({ ...tranche, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="sm:col-span-3">
                    <label className={label}>Note (optional)</label>
                    <input className={field} placeholder={`e.g. first ${selected.asset_code === 'XAU' ? '100 grams' : '30 kg'} exit`} value={tranche.note} onChange={(e) => setTranche({ ...tranche, note: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap gap-2 sm:col-span-3">
                    <button className={btn} disabled={busy || !entrySaved || remainingKg <= 0}>Record partial closing #{partials.length + 1} &amp; export PDF</button>
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busy || !entrySaved || remainingKg <= 0}
                      onClick={() => recordPartial(undefined, true)}
                    >
                      Close entire remaining position &amp; export PDF
                    </button>
                  </div>
                </form>
                )}
                {isBank ? (
                  <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-slate-400">Hedge size</span>
                      <p className="text-sm font-semibold tabular-nums">{bankTranchePreview.ounces} oz</p>
                    </div>
                    <div>
                      <span className="text-slate-400">Buy/sell + global swap - commissions</span>
                      <p className="text-sm font-semibold tabular-nums">{usd(bankTranchePreview.beforeCommissions)} - {usd(bankTranchePreview.commissions)}</p>
                    </div>
                    <div>
                      <span className="text-slate-400">Tranche net profit</span>
                      <p className={`text-sm font-semibold tabular-nums ${bankTranchePreview.netProfit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {usd(bankTranchePreview.netProfit)} USD
                      </p>
                    </div>
                  </div>
                ) : (
                  <Breakdown
                    calc={tranchePreview}
                    expenses={Number(selected.total_expenses_usd)}
                    short={isPremium}
                    entryQty={Number(selected.trade_legs?.physicalQuantityKg ?? legs.physicalQuantityKg ?? 0)}
                    closedQty={num(tranche.closedQuantityKg)}
                    localEntry={num(String(selected.trade_legs?.localEntryPriceUsdPerKg ?? legs.localEntryPriceUsdPerKg))}
                    localClose={num(tranche.localClosingPriceUsdPerKg)}
                    brokerEntry={num(String(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? legs.brokerEntryPriceUsdPerOz))}
                    brokerClose={num(tranche.brokerClosePriceUsdPerOz)}
                    lots={num(tranche.closedBrokerLots)}
                    finalClosing={remainingKg <= 0}
                    snapshots={snapshots}
                  />
                )}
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
                  Leave gross blank to sum the recorded partial/full closing results (or bank hedging / jewelry result).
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
          </>
        )}
      </div>
    </main>
  )
}
