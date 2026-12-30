'use client'

import { te, useLanguage } from '@/lib/i18n'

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
  lotBasis: LotBasis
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
  lotBasis: LotBasis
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

type LotBasis = 'oz' | 'metric'

// Two broker lot bases, one identical P&L formula:
// hedge P/L = broker price difference x (lots x unitsPerLot), with broker price
// quoted in brokerPriceUnit (USD per hedgeUnit).
//   oz:     XAG 1.0 lot = 5,000 oz (step 0.01 = 50 oz), XAU 1.0 lot = 100 oz (step 0.001 = 0.1 oz), USD/oz
//   metric: 1.0 lot = 1 kg = 1,000 g (step 0.001 = 1 g); XAG USD/kg (1 kg/lot), XAU USD/g (1,000 g/lot)
const hedgeMeta = (assetCode: string, basis: LotBasis = 'oz') =>
  basis === 'metric'
    ? {
        basis: 'metric' as LotBasis,
        step: 0.001,
        unitsPerLot: assetCode === 'XAU' ? 1000 : 1,
        hedgeUnit: assetCode === 'XAU' ? 'g' : 'kg',
        brokerPriceUnit: assetCode === 'XAU' ? 'USD/g' : 'USD/kg',
        gramsPerUnit: assetCode === 'XAU' ? 1 : 1000,
      }
    : {
        basis: 'oz' as LotBasis,
        step: assetCode === 'XAU' ? 0.001 : 0.01,
        unitsPerLot: assetCode === 'XAU' ? 100 : 5000,
        hedgeUnit: 'oz',
        brokerPriceUnit: 'USD/oz',
        gramsPerUnit: 31.1034768,
      }
const detailValue = (d: unknown, key: string) =>
  d && typeof d === 'object' ? (d as Record<string, unknown>)[key] : undefined
const basisOf = (d?: unknown): LotBasis => (detailValue(d, 'lotBasis') === 'metric' ? 'metric' : 'oz')
const unitsPerLotOf = (assetCode: string, d?: unknown) => {
  const v = detailValue(d, 'unitsPerLot')
  return v != null ? Number(v) : hedgeMeta(assetCode, basisOf(d)).unitsPerLot
}
const hedgeUnitOf = (assetCode: string, d?: unknown) =>
  String(detailValue(d, 'hedgeUnit') ?? hedgeMeta(assetCode, basisOf(d)).hedgeUnit)
const brokerPriceUnitOf = (assetCode: string, d?: unknown) =>
  String(detailValue(d, 'brokerPriceUnit') ?? hedgeMeta(assetCode, basisOf(d)).brokerPriceUnit)
const toOunces = (units: number, unit: string) =>
  unit === 'oz' ? units : unit === 'kg' ? units * 32.1507466 : units / 31.1034768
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
  unitsPerLot: number
  hedgeUnit: string
  brokerPriceUnit: string
}) {
  const hedgeUnits = args.lots * args.unitsPerLot
  const ounces = toOunces(hedgeUnits, args.hedgeUnit)
  const physical = r2(
    (args.short ? args.localEntry - args.localClose : args.localClose - args.localEntry) * args.qtyKg,
  )
  const hedge = r2(
    (args.short ? args.brokerClose - args.brokerEntry : args.brokerEntry - args.brokerClose) * hedgeUnits,
  )
  const before = r2(physical + hedge)
  const commissions = r2(args.localComm + args.brokerComm)
  return {
    hedgeUnits,
    unitsPerLot: args.unitsPerLot,
    hedgeUnit: args.hedgeUnit,
    brokerPriceUnit: args.brokerPriceUnit,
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
  lotBasis: 'oz',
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
  lotBasis: 'oz',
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
    lotBasis: form.lotBasis,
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
  const { t } = useLanguage()
  const expenseThis = finalClosing ? expenses : 0
  const netThis = r2(calc.netAfterCommissions - expenseThis)
  const diff = short ? brokerClose - brokerEntry : brokerEntry - brokerClose
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-[#071426] p-3 text-xs">
      <p className="font-semibold text-[#d4b46a]">{t("Live P&L calculation preview")}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="text-slate-400">{t("Total operation")} {short ? 'sale' : 'purchase'} {t("(entry)")}</span>
          <p className="tabular-nums">{entryQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(entryQty * localEntry))} {"USD"}</p>
        </div>
        <div>
          <span className="text-slate-400">{t("This closing")} {short ? 'sale' : 'purchase'} {t("value")}</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(closedQty * localEntry))} {"USD"}</p>
        </div>
        <div>
          <span className="text-slate-400">{t("This closing local")} {short ? t("buy / settlement") : t("sale / proceeds")}</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localClose)} = {usd(r2(closedQty * localClose))} {"USD"}</p>
        </div>
        <div>
          <span className="text-slate-400">{t("Local physical result")}</span>
          <p className={`font-semibold tabular-nums ${calc.physical >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(calc.physical)} {"USD"} </p>
        </div>
        <div>
          <span className="text-slate-400">{t("Broker price difference (")}{short ? t("close - entry, long hedge") : t("entry - close, short hedge")})</span>
          <p className="tabular-nums">{diff.toFixed(4)} {calc.brokerPriceUnit} {t("x")} {lots} {t("lots x")} {calc.unitsPerLot} {calc.hedgeUnit}{t("/lot")} ({calc.hedgeUnits.toLocaleString('en-US')} {calc.hedgeUnit} ≈ {r2(calc.ounces)} {t("oz")})</p>
        </div>
        <div>
          <span className="text-slate-400">{t("Broker hedge result")}</span>
          <p className={`font-semibold tabular-nums ${calc.hedge >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(calc.hedge)} {"USD"} </p>
        </div>
        <div>
          <span className="text-slate-400">{t("Gross before commissions")}</span>
          <p className="text-sm font-semibold tabular-nums">{usd(calc.before)} {"USD"}</p>
        </div>
        <div>
          <span className="text-slate-400">{t("Net after commissions (")}{usd(calc.commissions)} {t("USD) &")} {finalClosing ? t("extra expenses") : t("no extra expenses yet")}</span>
          <p className={`text-sm font-semibold tabular-nums ${netThis >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {usd(netThis)} {"USD"} </p>
        </div>
      </div>
      {snapshots.length > 0 && (
        <div className="overflow-x-auto pt-1">
          <p className="mb-1 text-slate-400">{t("Investor profit shares for this closing (posted automatically when recorded)")}</p>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-700 text-slate-400">
                <th className="p-1">{t("Investor")}</th>
                <th className="p-1">{t("Share %")}</th>
                <th className="p-1 text-right">{t("Profit / loss USD")}</th>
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
  unitsPerLot: number
  hedgeUnit: string
}) {
  const commissions = r2(args.localCommissionUsd + args.brokerCommissionUsd)
  const hedgeUnits = args.brokerLots * args.unitsPerLot
  return {
    hedgeUnits: r2(hedgeUnits),
    hedgeUnit: args.hedgeUnit,
    ounces: r2(toOunces(hedgeUnits, args.hedgeUnit)),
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
    lotBasis: form.lotBasis,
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

function strategyLabel(type: string, tr: (s: string) => string) {
  if (type === 'local_sale_comex') return tr("Premium (sell physical / buy hedge)")
  if (type === 'local_purchase_comex') return tr("Discount (buy physical / sell hedge)")
  if (type === 'bank_hedging') return tr("Bank hedging (two brokers / global swap)")
  if (type === 'jewelry_manufacture') return tr("Jewelry manufacture")
  return type.replaceAll('_', ' ')
}

function trancheColumns(isBank: boolean, assetCode: string, basis: LotBasis, tr: (s: string) => string): string[] {
  const lotHead = tr(`Lots (${hedgeMeta(assetCode, basis).hedgeUnit})`)
  return isBank
    ? ['#', lotHead, tr("Capital used"), tr("Buy/sell profit"), tr("Global swap"), tr("Commissions"), tr("Net USD"), tr("Note")]
    : ['#', tr("Type"), tr(`Qty (${qtyUnit(assetCode)})`), lotHead, tr("Local P/L"), tr("Hedge P/L"), tr("Commissions"), tr("Net USD"), tr("Note")]
}

function trancheRow(p: PartialClosing, isBank: boolean, assetCode: string, tr: (s: string) => string): (string | number)[] {
  const d = p.details || {}
  const unit = hedgeUnitOf(assetCode, d)
  const units = d.hedgeUnits != null ? Number(d.hedgeUnits) : Number(d.hedgeOunces ?? 0)
  const lotText = `${Number(d.closedBrokerLots ?? 0)} (${units.toLocaleString('en-US')} ${unit})`
  if (isBank) {
    return [
      p.tranche_number,
      lotText,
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
    d.closingType === 'full' ? tr("Full") : tr("Partial"),
    Number(d.closedQuantityKg ?? 0),
    lotText,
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

const investorShareColumns = (tr: (s: string) => string) => {
  return [
    tr("Investor"),
    tr("Email"),
    tr("Eligible capital"),
    tr("Eligible value USD"),
    tr("Share %"),
    tr("This closing USD"),
    tr("Cumulative net USD"),
  ]
}

const policyNote = (tr: (s: string) => string) =>
  tr("Investor shares follow the Start & snapshot policy: eligible capital of each active investor in the operation asset at start, valued at the operation USD valuation price. Deposits or withdrawals after start do not change this operation's shares.")

export default function AdminOperationsPage() {
  const { t } = useLanguage()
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
  const [expAsset, setExpAsset] = useState("USD")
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

  const activeAssetCode = selected?.asset_code || assetCode
  const activeBasis: LotBasis = selected
    ? basisOf(selected.trade_legs || selected.bank_hedging_details)
    : legs.lotBasis
  const activeMeta = hedgeMeta(activeAssetCode, activeBasis)
  const formMeta = hedgeMeta(activeAssetCode, legs.lotBasis)
  const wizardMeta = hedgeMeta(assetCode, legs.lotBasis)
  const bankMeta = hedgeMeta(activeAssetCode, basisOf(selected?.bank_hedging_details || bank))
  const entryHedgeUnits = r2(num(legs.brokerLots) * formMeta.unitsPerLot)
  const entryEquivKg = r2(toOunces(num(legs.brokerLots) * formMeta.unitsPerLot, formMeta.hedgeUnit) / 32.1507466)
  const wizardHedgeUnits = r2(num(legs.brokerLots) * wizardMeta.unitsPerLot)
  const wizardEquivKg = r2(toOunces(num(legs.brokerLots) * wizardMeta.unitsPerLot, wizardMeta.hedgeUnit) / 32.1507466)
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
        unitsPerLot: unitsPerLotOf(activeAssetCode, selected?.trade_legs || legs),
        hedgeUnit: hedgeUnitOf(activeAssetCode, selected?.trade_legs || legs),
        brokerPriceUnit: brokerPriceUnitOf(activeAssetCode, selected?.trade_legs || legs),
      }),
    [tranche, isPremium, selected, legs, activeAssetCode],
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
        unitsPerLot: unitsPerLotOf(activeAssetCode, selected?.bank_hedging_details || bank),
        hedgeUnit: hedgeUnitOf(activeAssetCode, selected?.bank_hedging_details || bank),
      }),
    [bank, selected, activeAssetCode],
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
        unitsPerLot: unitsPerLotOf(activeAssetCode, selected?.bank_hedging_details),
        hedgeUnit: hedgeUnitOf(activeAssetCode, selected?.bank_hedging_details),
      }),
    [bankTranche, selected, activeAssetCode],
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
        setError(errorMessage(e, t("Could not load operations")))
      } finally {
        setLoading(false)
      }
    })()
  }, [session, refresh, t])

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
      .catch((e: unknown) => setError(errorMessage(e, t("Could not load details"))))
  }, [selectedId, loadDetails, operations, t])

  function selectOperation(o: Operation) {
    setSelectedId(o.id)
    setCloseGross('')
    setError('')
    setMessage('')
    const saved = o.trade_legs
    const bh = o.bank_hedging_details
    const basis = basisOf(saved || bh)
    const short = o.operation_type !== 'local_purchase_comex'
    setLegs({
      short,
      lotBasis: basis,
      physicalQuantityKg: saved?.physicalQuantityKg != null ? String(saved.physicalQuantityKg) : String(o.quantity_used),
      localEntryPriceUsdPerKg: saved?.localEntryPriceUsdPerKg != null ? String(saved.localEntryPriceUsdPerKg) : '',
      brokerLots: saved?.brokerLots != null ? String(saved.brokerLots) : String(hedgeMeta(o.asset_code, basis).step),
      brokerEntryPriceUsdPerOz: saved?.brokerEntryPriceUsdPerOz != null ? String(saved.brokerEntryPriceUsdPerOz) : '',
    })
    setTranche({ ...emptyTranche })
    setBank({
      freeSwapBroker: bh?.freeSwapBroker != null ? String(bh.freeSwapBroker) : '',
      swapBroker: bh?.swapBroker != null ? String(bh.swapBroker) : '',
      buySellProfitUsd: bh?.buySellProfitUsd != null ? String(bh.buySellProfitUsd) : '',
      capitalUsedUsd: bh?.capitalUsedUsd != null ? String(bh.capitalUsedUsd) : '0',
      lotBasis: basis,
      brokerLots: bh?.brokerLots != null ? String(bh.brokerLots) : String(hedgeMeta(o.asset_code, basis).step),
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
      setError(errorMessage(e, t("Action failed")))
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
    }, t("Draft operation created."))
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
        p_lot_basis: legs.lotBasis,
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
          ? t("Operation #{op} recorded, entry PDF exported, and {n} investor snapshot(s) captured — ready for Step 2 closing.")
              .replace('{op}', String(created?.operation_number ?? ''))
              .replace('{n}', String(snapCount))
          : t("Operation #{op} recorded and entry PDF exported. No eligible investor capital was found in {asset}; add investors and approve a deposit before recording a closing so P&L can be divided.")
              .replace('{op}', String(created?.operation_number ?? ''))
              .replace('{asset}', assetCode),
      )
    } catch (e) {
      setError(errorMessage(e, t("Action failed")))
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
    }, t("Operation marked as planned."))
  }

  async function startOperation() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('start_operation', { p_operation_id: selected.id })
      if (rpcError) throw rpcError
    }, t("Operation started and investor balances snapshotted."))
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
    }, t("Extra expense recorded and deducted from net result."))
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
      setMessage(t("Entry data recorded and PDF exported — now record partial or full closings."))
    } catch (e) {
      setError(errorMessage(e, t("Action failed")))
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
    }, t("Jewelry details saved and net result computed."))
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
    }, t("Bank hedging calculation saved — net profit computed."))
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
    }, fullClose ? t("Full closing recorded — PDF report exported.") : t("Partial closing recorded — PDF report exported."))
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
          p_description: te(`Jewelry custody withdrawal for operation #${selected.operation_number}`),
          p_operation_id: selected.id,
        })
        if (rpcError) throw rpcError
      } else {
        const scrapKg = Number(jewelry.returnedScrapGrams) / 1000
        if (scrapKg > 0) {
          const { error: scrapError } = await supabase.rpc('record_fund_receipt', {
            p_asset_code: 'XAG',
            p_amount: Number(scrapKg.toFixed(6)),
            p_description: te(`Scrap return for operation #${selected.operation_number}`),
          })
          if (scrapError) throw scrapError
        }
        const laborRevenue = Number((weight * Number(jewelry.saleLaborPerGramUsd)).toFixed(2))
        if (laborRevenue > 0) {
          const { error: cashError } = await supabase.rpc('record_fund_receipt', {
            p_asset_code: "USD",
            p_amount: laborRevenue,
            p_description: te(`Labor revenue for operation #${selected.operation_number}`),
          })
          if (cashError) throw cashError
        }
      }
    }, direction === 'withdrawal'
      ? t("Jewelry custody withdrawal logged.")
      : t("Jewelry custody return logged."))
  }

  async function closeOperation() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('close_operation', {
        p_operation_id: selected.id,
        p_gross_result_usd: closeGross.trim() === '' ? null : Number(closeGross),
      })
      if (rpcError) throw rpcError
    }, t("Operation closed and allocations calculated."))
  }

  async function approveProfits() {
    if (!selected) return
    await run(async () => {
      const { error: rpcError } = await supabase.rpc('approve_operation_profits', { p_operation_id: selected.id })
      if (rpcError) throw rpcError
    }, t("Profit/loss allocations posted to investor accounts."))
  }

  function entryPdf(o: Operation) {
    const tl = o.trade_legs
    if (!tl) return
    const isPremiumOp = Boolean(tl.short ?? o.operation_type !== 'local_purchase_comex')
    const unitsPerLot = unitsPerLotOf(o.asset_code, tl)
    const hedgeUnit = hedgeUnitOf(o.asset_code, tl)
    const brokerPriceUnit = brokerPriceUnitOf(o.asset_code, tl)
    const lots = Number(tl.brokerLots ?? 0)
    const hedgeUnits = r2(lots * unitsPerLot)
    const u = qtyUnit(o.asset_code)
    const pu = priceUnit(o.asset_code)
    const entryQty = Number(tl.physicalQuantityKg ?? o.quantity_used)
    const localEntry = Number(tl.localEntryPriceUsdPerKg ?? 0)
    const shares = snapshots.reduce((sum, s) => sum + Number(s.eligible_value_usd || 0), 0)

    const sections: PdfSection[] = [
      {
        title: te("Operation record & Phase 1 entry details"),
        columns: ['Field', 'Value'],
        rows: [
          [te("Operation number"), `#${o.operation_number}`],
          [te("Operation name"), o.title],
          [te("Created date"), day(o.created_at)],
          [te("Start / snapshot date"), o.started_at ? day(o.started_at) : '-'],
          [te("Strategy"), isPremiumOp ? te("Premium (sell local physical / buy broker hedge)") : te("Discount (buy local physical / sell broker hedge)")],
          [te("Asset"), te(`${o.asset_code} (physical in ${qtyWord(o.asset_code)})`)],
          [te("Asset quantity"), `${entryQty.toLocaleString('en-US')} ${u}`],
          [isPremiumOp ? te("Local sell entry price") : te("Local buy entry price"), `${usd(localEntry)} ${pu}`],
          [te("Total operation entry sale / purchase value"), `${usd(r2(entryQty * localEntry))} USD (${entryQty.toLocaleString('en-US')} x ${usd(localEntry)})`],
          [isPremiumOp ? te("Broker buy entry price") : te("Broker sell entry price"), `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? 0))} ${brokerPriceUnit}`],
          [te("Broker lot size / hedge"), `${lots} lots / ${hedgeUnits.toLocaleString('en-US')} ${hedgeUnit} (${unitsPerLot} ${hedgeUnit}/lot; ≈ ${r2(toOunces(hedgeUnits, hedgeUnit))} oz)`],
          [te("Valuation price"), `${usd(o.valuation_price_usd)} ${pu}`],
          [te("Eligible capital / value"), `${Number(o.total_eligible_balance).toLocaleString('en-US')} ${u} / ${usd(shares)} USD`],
          [te("Extra expenses so far"), `${usd(o.total_expenses_usd)} USD`],
          [te("Status"), o.status],
        ],
        notes: [
          te("Phase 1 entry record. Closing prices, commissions and each investor's profit share are exported with every partial or full closing."),
          policyNote(te),
        ],
      },
    ]

    if (snapshots.length) {
      sections.push({
        title: te("Participating investors (according to start snapshot policy)"),
        columns: [te("Investor"), te("Email"), te("Eligible capital"), te("Valuation USD"), te("Eligible value USD"), te("Share %")],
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
        title: te("Participating investors"),
        columns: ['Notice'],
        rows: [[te("No eligible investor capital was captured in the start snapshot for this operation.")]],
        notes: [te("Add investors and approve a deposit in the operation asset before Start & snapshot; profit cannot be allocated without a positive snapshot.")],
      })
    }

    void downloadPdf({
      filename: `dmex-operation-${o.operation_number}-entry.pdf`,
      title: te(`Operation Entry Record - #${o.operation_number}`),
      subtitle: `DMEX - ${o.title} | Created ${day(o.created_at)}`,
      meta: [
        [te("Operation ID"), o.id],
        [te("Operation number"), `#${o.operation_number}`],
        [te("Name"), o.title],
        [te("Created date"), day(o.created_at)],
        [te("Start date"), o.started_at ? day(o.started_at) : '-'],
        [te("Strategy"), strategyLabel(o.operation_type, te)],
        [te("Asset"), o.asset_code],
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
    const unitsPerLot = unitsPerLotOf(selected.asset_code, d.unitsPerLot != null ? d : tl)
    const hedgeUnit = hedgeUnitOf(selected.asset_code, d.unitsPerLot != null ? d : tl)
    const brokerPriceUnit = brokerPriceUnitOf(selected.asset_code, d.unitsPerLot != null ? d : tl)
    const u = qtyUnit(selected.asset_code)
    const pu = priceUnit(selected.asset_code)
    const expenseThisClosing = d.expensesDeductedUsd != null ? Number(d.expensesDeductedUsd) : expenseThisClosingFallback
    const netThisClosing = r2(p.net_after_commissions_usd - expenseThisClosing)
    const totalSale = Number(d.totalOperationSaleUsd ?? r2(entryKg * Number(tl.localEntryPriceUsdPerKg ?? d.localEntryPriceUsdPerKg ?? 0)))

    const sections: PdfSection[] = [
      {
        title: te("Total operation details (through this closing)"),
        columns: ['Field', 'Value'],
        rows: [
          [te("Operation number / name"), `#${selected.operation_number} - ${selected.title}`],
          [te("Created date / start date"), `${day(selected.created_at)} / ${selected.started_at ? day(selected.started_at) : '-'}`],
          [te("Strategy"), strategyLabel(selected.operation_type, te)],
          [te("Asset"), te(`${selected.asset_code} (physical in ${qtyWord(selected.asset_code)})`)],
          [te("Entry asset quantity"), `${entryKg.toLocaleString('en-US')} ${u}`],
          ...(isBankTranche
            ? [
                [te("Entry broker lots"), `${entryLots} lots (${r2(entryLots * unitsPerLot).toLocaleString('en-US')} ${hedgeUnit})`],
              ]
            : [
                [isPremiumTranche ? te("Local sell entry price") : te("Local buy entry price"), `${usd(Number(tl.localEntryPriceUsdPerKg ?? d.localEntryPriceUsdPerKg ?? 0))} ${pu}`],
                [te("Total operation entry sale / purchase value"), `${usd(totalSale)} USD`],
                [isPremiumTranche ? te("Broker buy entry price") : te("Broker sell entry price"), `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? d.brokerEntryPriceUsdPerOz ?? 0))} ${brokerPriceUnit}`],
                [te("Broker lot size / hedge"), `${entryLots} lots / ${r2(entryLots * unitsPerLot).toLocaleString('en-US')} ${hedgeUnit} (${unitsPerLot} ${hedgeUnit}/lot)`],
              ]),
          [te("Cumulative closed"), isBankTranche ? `${closedLots} lots` : `${closedKg.toLocaleString('en-US')} ${u} / ${closedLots} lots`],
          [te("Remaining quantity (entry minus closed)"), isBankTranche ? `${r2(Math.max(0, entryLots - closedLots))} lots` : `${r2(Math.max(0, entryKg - closedKg)).toLocaleString('en-US')} ${u} / ${r2(Math.max(0, entryLots - closedLots))} lots`],
          [te("Total operation extra expenses"), `${usd(expenses)} USD`],
          [te("Cumulative gross after commissions"), `${usd(cumulativeGross)} USD`],
          [te("Cumulative net after extra expenses"), `${usd(cumulativeNet)} USD`],
        ],
        notes: [te("Each partial closing deducts its closed quantity and lots from the operation entry; the remaining quantity is shown above. Operation extra expenses are deducted once from the cumulative result, not from every closing.")],
      },
    ]

    if (isBankTranche) {
      sections.push({
        title: te(`Bank hedging closing #${p.tranche_number} calculation (global swap)`),
        columns: ['Field', 'Value'],
        rows: [
          [te("Broker lots"), `${Number(d.closedBrokerLots ?? 0)} (${(d.hedgeUnits != null ? Number(d.hedgeUnits) : Number(d.hedgeOunces ?? 0)).toLocaleString('en-US')} ${hedgeUnit})`],
          [te("Capital used"), `${usd(Number(d.capitalUsedUsd ?? 0))} USD`],
          [te("Buy/sell profit"), `${usd(Number(d.buySellProfitUsd ?? 0))} USD`],
          [te("Global swap (regardless of long/short)"), `${usd(Number(d.swapUsd ?? 0))} USD`],
          [te("Office / local commission"), `${usd(Number(d.localCommissionUsd ?? 0))} USD`],
          [te("Broker commission"), `${usd(Number(d.brokerCommissionUsd ?? 0))} USD`],
          [te("Total commissions"), `${usd(Number(d.totalCommissionsUsd ?? 0))} USD`],
          [te("Net after commissions"), `${usd(p.net_after_commissions_usd)} USD`],
          [te("Extra expenses deducted this closing"), `${usd(expenseThisClosing)} USD`],
          [te("Net profit this closing after expenses"), `${usd(netThisClosing)} USD`],
          [te("Note"), p.note || '-'],
        ],
        notes: [te("The swap is applied globally regardless of long or short position."), te("Each investor's share of this net result was divided and posted to their USD profit ledger.")],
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
        title: isFull ? te("Full closing calculation & P&L") : te(`Partial closing #${p.tranche_number} calculation & P&L`),
        columns: ['Field', 'Value'],
        rows: [
          [te("Closed quantity (deducted from entry)"), `${closedQty.toLocaleString('en-US')} ${u}`],
          [te("Total entry sale / purchase of operation"), `${entryKg.toLocaleString('en-US')} x ${usd(localEntry)} = ${usd(totalSale)} USD`],
          [isPremiumTranche ? te("Sale value of closed quantity") : te("Purchase cost of closed quantity"), `${closedQty.toLocaleString('en-US')} x ${usd(localEntry)} = ${usd(Number(d.closedEntrySaleUsd ?? r2(closedQty * localEntry)))} USD`],
          [isPremiumTranche ? te("Local buying / closing price") : te("Local selling / closing price"), `${usd(localClose)} ${pu}`],
          [isPremiumTranche ? te("Local settlement of closed quantity") : te("Local proceeds of closed quantity"), `${closedQty.toLocaleString('en-US')} x ${usd(localClose)} = ${usd(Number(d.closedLocalSettlementUsd ?? r2(closedQty * localClose)))} USD`],
          [te("Local physical result"), `${usd(Number(d.physicalResultUsd ?? 0))} USD`],
          [te("Closed broker lots"), `${closedLotsHere} lots (${(d.hedgeUnits != null ? Number(d.hedgeUnits) : r2(closedLotsHere * unitsPerLot)).toLocaleString('en-US')} ${hedgeUnit})`],
          [
            isPremiumTranche ? te("Broker price difference (close - entry, long hedge)") : te("Broker price difference (entry - close, short hedge)"),
            `${usd(isPremiumTranche ? brokerClose : brokerEntry)} - ${usd(isPremiumTranche ? brokerEntry : brokerClose)} = ${priceDiff.toFixed(4)} ${brokerPriceUnit}`,
          ],
          [te("Broker hedge P/L"), `${priceDiff.toFixed(4)} x ${closedLotsHere} lots x ${unitsPerLot} ${hedgeUnit}/lot = ${usd(Number(d.hedgeResultUsd ?? 0))} USD`],
          [te("Gross before commissions"), `${usd(Number(d.beforeCommissionsUsd ?? 0))} USD`],
          [te("Office / local commission"), `${usd(Number(d.localCommissionUsd ?? 0))} USD`],
          [te("Broker commission"), `${usd(Number(d.brokerCommissionUsd ?? 0))} USD`],
          [te("Total commissions"), `${usd(Number(d.totalCommissionsUsd ?? 0))} USD`],
          [te("Net after commissions"), `${usd(p.net_after_commissions_usd)} USD`],
          [te("Extra expenses deducted this closing"), `${usd(expenseThisClosing)} USD`],
          [te("Net profit this closing after expenses"), `${usd(netThisClosing)} USD`],
          [te("Note"), p.note || '-'],
        ],
        notes: [te("Calculated from the saved entry prices and the closing data entered for this transaction. Each investor's share of this net result was divided and posted to their USD profit ledger.")],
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
        : [[te("No eligible investors in start snapshot"), '-', '-', '-', '0.00%', 0, 0]]
    }

    sections.push({
      title: te("Investor profit shares (divided & posted with this closing)"),
      columns: investorShareColumns(te),
      rows: shareRows,
      notes: [
        policyNote(te),
        te("This closing USD is each investor's share of this transaction's net profit/loss, already posted to their USD profit ledger; cumulative net USD is the sum of their posted shares across closings."),
        ...(snapshots.length ? [] : [te("Add investors and approve a deposit in the operation asset before Start & snapshot to enable profit allocation.")]),
      ],
    })

    void downloadPdf({
      filename: `dmex-operation-${selected.operation_number}-${isBankTranche ? 'tranche' : isFull ? 'full-closing' : 'partial-closing'}-${p.tranche_number}.pdf`,
      title: `${isFull ? te("Full Closing Report") : isBankTranche ? `Tranche #${p.tranche_number}` : te(`Partial Closing Report #${p.tranche_number}`)}`,
      subtitle: te(`DMEX - Operation #${selected.operation_number}: ${selected.title} | Created ${day(selected.created_at)}`),
      meta: [
        [te("Operation ID"), selected.id],
        [te("Operation number"), `#${selected.operation_number}`],
        [te("Operation name"), selected.title],
        [te("Created date"), day(selected.created_at)],
        [te("Start date"), selected.started_at ? day(selected.started_at) : '-'],
        [te("Tranche ID"), p.id],
        ['Recorded', new Date(p.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })],
        [te("Strategy"), strategyLabel(selected.operation_type, te)],
        [te("Asset"), selected.asset_code],
        [te("Closing type"), isBankTranche ? 'Tranche' : isFull ? te("Full closing") : te("Partial closing")],
      ],
      sections,
    })
  }

  function operationPdf(o: Operation) {
    const sections: PdfSection[] = []
    const u = qtyUnit(o.asset_code)
    const meta: [string, string][] = [
      [te("Operation ID"), o.id],
      [te("Operation number"), `#${o.operation_number}`],
      [te("Name"), o.title],
      [te("Created date"), day(o.created_at)],
      [te("Status"), o.status],
      [te("Strategy"), strategyLabel(o.operation_type, te)],
      [te("Asset / quantity"), `${o.asset_code} ${Number(o.quantity_used).toLocaleString()} ${u}`],
      [te("Valuation price"), `${usd(o.valuation_price_usd)} ${priceUnit(o.asset_code)}`],
      [te("Eligible capital"), `${Number(o.total_eligible_balance).toLocaleString()} ${o.asset_code}`],
      [te("Extra expenses"), `${usd(o.total_expenses_usd)} USD`],
      [te("Gross result (after commissions)"), o.gross_result_usd == null ? '-' : `${usd(o.gross_result_usd)} USD`],
      [te("Net result (after expenses)"), o.net_result_usd == null ? '-' : `${usd(o.net_result_usd)} USD`],
      [te("Started / closed"), `${o.started_at ? day(o.started_at) : '-'} / ${o.closed_at ? day(o.closed_at) : '-'}`],
    ]

    const tl = o.trade_legs
    if (tl) {
      const isPremiumOp = Boolean(tl.short ?? o.operation_type !== 'local_purchase_comex')
      const unitsPerLot = unitsPerLotOf(o.asset_code, tl)
      const hedgeUnit = hedgeUnitOf(o.asset_code, tl)
      const brokerPriceUnit = brokerPriceUnitOf(o.asset_code, tl)
      const hedgeUnits = Number(tl.hedgeUnits ?? r2(Number(tl.brokerLots ?? 0) * unitsPerLot))
      const rows: (string | number)[][] = [
        [te("Strategy"), isPremiumOp ? te("Premium (sell local / buy hedge)") : te("Discount (buy local / sell hedge)")],
        [te("Broker lot basis"), basisOf(tl) === 'metric' ? te("kg / g (1.0 lot = 1 kg = 1,000 g)") : te("oz (broker lots)")],
        [te("Physical quantity"), `${Number(tl.physicalQuantityKg ?? 0).toLocaleString('en-US')} ${u}`],
        [isPremiumOp ? te("Local selling / entry price") : te("Local buying / entry price"), `${usd(Number(tl.localEntryPriceUsdPerKg ?? 0))} ${priceUnit(o.asset_code)}`],
        [te("Broker lots / hedge"), `${Number(tl.brokerLots ?? 0)} lots / ${hedgeUnits.toLocaleString('en-US')} ${hedgeUnit} (${unitsPerLot} ${hedgeUnit}/lot)`],
        [isPremiumOp ? te("Broker buying / entry price") : te("Broker selling / entry price"), `${usd(Number(tl.brokerEntryPriceUsdPerOz ?? 0))} ${brokerPriceUnit}`],
      ]
      sections.push({
        title: te("Premium / Discount entry data (Phase 1)"),
        columns: ['Field', 'Value'],
        rows,
        notes: [te("Closing prices, closed quantities, commissions and P&L are recorded with each partial or full closing below.")],
      })
    }

    const bh = o.bank_hedging_details
    if (bh) {
      sections.push({
        title: te("Bank hedging calculation (two brokers / global swap)"),
        columns: ['Field', 'Value'],
        rows: [
          [te("Free-swap broker"), String(bh.freeSwapBroker || '-')],
          [te("Swap-paying broker"), String(bh.swapBroker || '-')],
          [te("Buy / sell profit"), `${usd(Number(bh.buySellProfitUsd ?? 0))} USD`],
          [te("Capital used"), `${usd(Number(bh.capitalUsedUsd ?? 0))} USD`],
          [te("Broker lots / hedge"), `${Number(bh.brokerLots ?? 0)} lots / ${(bh.hedgeUnits != null ? Number(bh.hedgeUnits) : r2(Number(bh.brokerLots ?? 0) * unitsPerLotOf(o.asset_code, bh))).toLocaleString('en-US')} ${hedgeUnitOf(o.asset_code, bh)} (${unitsPerLotOf(o.asset_code, bh)} ${hedgeUnitOf(o.asset_code, bh)}/lot)`],
          [te("Global swap (regardless of long/short)"), `${usd(Number(bh.swapUsd ?? 0))} USD`],
          [te("Office / local commission"), `${usd(Number(bh.localCommissionUsd ?? 0))} USD`],
          [te("Broker commission"), `${usd(Number(bh.brokerCommissionUsd ?? 0))} USD`],
          [te("Net profit"), `${usd(Number(bh.netProfitUsd ?? 0))} USD`],
        ],
        notes: [te("The swap is applied globally by the swap broker regardless of whether the position is long or short; the free-swap broker applies no swap.")],
      })
    }

    const jew = o.jewelry_details
    if (jew) {
      sections.push({
        title: te("Jewelry manufacture details"),
        columns: ['Field', 'Value'],
        rows: Object.entries(jew).map(([k, v]) => [k.replaceAll(/([A-Z])/g, ' $1'), String(v ?? '-')]),
      })
    }

    if (expenses.length) {
      sections.push({
        title: te("Extra expenses"),
        columns: [te("Description"), te("Amount"), te("Asset"), te("USD valuation")],
        rows: expenses.map((x) => [x.description, String(x.amount), x.asset_code, usd(x.usd_valuation)]),
      })
    }

    const isBankOperation = o.operation_type === 'bank_hedging'
    if (partials.length) {
      sections.push({
        title: te("Partial closing tranches"),
        columns: trancheColumns(isBankOperation, o.asset_code, basisOf(o.trade_legs || o.bank_hedging_details), te),
        rows: partials.map((p) => trancheRow(p, isBankOperation, o.asset_code, te)),
      })
    }

    if (snapshots.length) {
      const finalNet = o.net_result_usd ?? 0
      sections.push({
        title: te("Investor profit shares (according to start snapshot policy)"),
        columns: investorShareColumns(te),
        rows: investorShareRows(snapshots, finalNet, finalNet),
        notes: [policyNote(te)],
      })
    }

    if (allocations.length) {
      sections.push({
        title: te("Profit / loss allocations"),
        columns: [te("Investor"), te("Eligible"), te("Profit / loss USD"), te("Status")],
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
      title: te(`Operation #${o.operation_number} - ${o.title}`),
      subtitle: te("DMEX - Complete transaction statement"),
      meta,
      sections,
    })
  }

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">{t("Loading operations...")}</main>
  }

  return (
    <main className="min-h-screen bg-[#071426] p-5 text-white md:p-9">
      <div className="mx-auto max-w-6xl">
        <button onClick={() => router.push('/admin')} className="mb-6 text-sm text-[#d4b46a]">
          {t("<- Admin dashboard")} </button>
        <h1 className="text-3xl font-bold text-[#d4b46a]">{t("Operations")}</h1>
        <p className="mt-2 text-slate-400">
          {t("Two steps only:")} <strong className="text-slate-200">{t("Step 1")}</strong> {t("records the operation and its entry details (name, generated number, date, metal, quantity, local and broker entry prices, lot size, investors) and exports the entry PDF;")}{' '}
          <strong className="text-slate-200">{t("Step 2")}</strong> {t("closes partially or entirely with full closing details, exact P&L, automatic investor profit posting and a PDF for every closing.")} </p>
        {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
        {message && <p className="mt-5 rounded-lg bg-emerald-950/50 p-3 text-emerald-300">{message}</p>}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWizardStep(1)}
            className={wizardStep === 1 ? btn : secondaryBtn}
          >
            {t("1 · Record operation & details")} </button>
          <button
            type="button"
            onClick={() => setWizardStep(2)}
            className={wizardStep === 2 ? btn : secondaryBtn}
          >
            {t("2 · Partial / full closing")} </button>
          <button
            type="button"
            onClick={() => setShowMoreTools((v) => !v)}
            className="ml-auto rounded-lg border border-slate-600 px-4 py-2.5 text-sm text-slate-300"
          >
            {showMoreTools ? 'Hide' : 'Show'} {t("more tools")} </button>
        </div>

        {wizardStep === 1 && (
          <section className={`${panel} mt-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-[#d4b46a]">{t("Step 1 — Record the operation & entry details")}</h2>
                <p className="mt-1 text-xs text-slate-400">
                  {t("Premium: sell local physical + buy broker long hedge. Discount: buy local physical + sell broker short hedge. Recording snapshots each active investor's eligible capital in this metal, locks the entry prices, and exports the entry PDF with the operation number, name, date, entry details and investor names.")} </p>
              </div>
              <div className="rounded-lg bg-[#071426] px-4 py-2 text-right text-xs">
                <p className="text-slate-400">{t("Auto-generated on save")}</p>
                <p className="text-sm font-semibold text-[#d4b46a]">#{nextOperationNumber} · {day(new Date())}</p>
              </div>
            </div>

            <form onSubmit={recordOperationAndEntry} className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <label className={label}>{t("Operation name")}</label>
                <input
                  className={field}
                  placeholder={t("e.g. Silver premium December")}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={label}>{t("Strategy")}</label>
                <select
                  className={field}
                  value={operationType}
                  onChange={(e) => {
                    setOperationType(e.target.value)
                    setLegs((prev) => ({ ...prev, short: e.target.value !== 'local_purchase_comex' }))
                  }}
                >
                  <option value="local_sale_comex">{t("Premium — sell physical / buy hedge")}</option>
                  <option value="local_purchase_comex">{t("Discount — buy physical / sell hedge")}</option>
                </select>
              </div>
              <div>
                <label className={label}>{t("Metal")}</label>
                <select className={field} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
                  <option value="XAG">{t("Silver (XAG) — kg / USD/kg")}</option>
                  <option value="XAU">{t("Gold (XAU) — grams / USD/g")}</option>
                </select>
              </div>
              <div>
                <label className={label}>{t("Physical quantity (")}{qtyWord(assetCode)})</label>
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
                  {operationType === 'local_sale_comex' ? t("Local sell entry price") : t("Local buy entry price")} ({priceUnit(assetCode)})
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
                <label className={label}>{t("Broker lot size")} {t(`(min ${wizardMeta.step} = ${r2(wizardMeta.step * wizardMeta.unitsPerLot)} ${wizardMeta.hedgeUnit})`)}</label>
                <input
                  className={field}
                  type="number"
                  min={wizardMeta.step}
                  step="any"
                  value={legs.brokerLots}
                  onChange={(e) => setLegs({ ...legs, brokerLots: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={label}>{t("Broker lot unit")}</label>
                <select
                  className={field}
                  value={legs.lotBasis}
                  onChange={(e) => {
                    const nextBasis = e.target.value as LotBasis
                    const nextMeta = hedgeMeta(assetCode, nextBasis)
                    setLegs((prev) => ({
                      ...prev,
                      lotBasis: nextBasis,
                      brokerLots: prev.brokerLots === '' ? String(nextMeta.step) : prev.brokerLots,
                    }))
                  }}
                >
                  <option value="oz">{t("Ounces (oz) — broker lots")}</option>
                  <option value="metric">{t("Kilograms / grams (kg / g)")}</option>
                </select>
              </div>
              <div>
                <label className={label}>
                  {operationType === 'local_sale_comex' ? t("Broker buy entry price") : t("Broker sell entry price")} ({wizardMeta.brokerPriceUnit}) </label>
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
              <div className="sm:col-span-2 lg:col-span-3">
                <label className={label}>{t("Description (optional)")}</label>
                <textarea
                  className={field}
                  placeholder={t("Notes about this operation")}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-4">
                <p className="text-xs text-slate-400">
                  {legs.lotBasis === 'metric'
                    ? t("kg / g basis: 1.0 lot = 1 kg = 1,000 g, min 0.001 = 1 g; broker price in")
                      + ` ${wizardMeta.brokerPriceUnit}.`
                    : t("oz basis: XAG 0.01 lot = 50 oz (1.0 = 5,000 oz), XAU 0.01 lot = 1 oz (1.0 = 100 oz); broker price in USD/oz.")} </p>
                <button className={btn} disabled={busy || !activeAssets.some((a) => a.code === assetCode)}>
                  {t("Record operation & entry → Step 2")} </button>
              </div>
            </form>

            <div className="mt-4 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
              <div>
                <span className="text-slate-400">{t("Broker hedge size")}</span>
                <p className="text-sm font-semibold tabular-nums">
                  {num(legs.brokerLots)} {t("lots (")}{wizardHedgeUnits.toLocaleString('en-US')} {wizardMeta.hedgeUnit}{t(")")} </p>
              </div>
              <div>
                <span className="text-slate-400">{t("Equivalent metal weight")}</span>
                <p className="text-sm font-semibold tabular-nums">{wizardEquivKg} {t("kg")} ({r2(toOunces(wizardHedgeUnits, wizardMeta.hedgeUnit))} {t("oz")})</p>
              </div>
              <div>
                <span className="text-slate-400">{t("What gets recorded")}</span>
                <p className="text-sm font-semibold text-emerald-400">{t("Entry locked + investor snapshot + entry PDF")}</p>
              </div>
            </div>
          </section>
        )}

        {wizardStep === 1 && (
          <section className={`${panel} mt-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-[#d4b46a]">{t("Continue with an existing operation")}</h2>
                <p className="mt-1 text-xs text-slate-400">
                  {t("Active operations are shown here. Closed operations stay in the archive (use the filter to find and open them).")} </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {(['active', 'closed', 'all'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setOpStatusFilter(f)}
                    className={opStatusFilter === f ? btn : secondaryBtn}
                  >
                    {f === 'active' ? t('Active') : f === 'closed' ? t("Archive (closed)") : t('All')}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3">
              <input
                className={field}
                placeholder={t("Search by operation number, name, metal, type, status...")}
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
                      {o.asset_code} &middot; {strategyLabel(o.operation_type, t)} &middot; {day(o.created_at)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => operationPdf(o)}
                    className="rounded border border-[#c5a45e]/40 px-2.5 py-1 text-xs text-[#d4b46a]"
                  >
                    {t("PDF")} </button>
                </div>
              ))}
              {!filteredOperations.length && (
                <p className="text-slate-400">
                  {opQuery.trim() ? t("No operations match this search/filter.") : opStatusFilter === 'closed' ? t("No closed operations in the archive yet.") : t("No active operations — record a new one in Step 1, or open the archive.")}
                </p>
              )}
            </div>
          </section>
        )}

        {wizardStep === 2 && !selected && (
          <section className={`${panel} mt-5`}>
            <h2 className="text-xl font-semibold text-[#d4b46a]">{t("No operation selected")}</h2>
            <p className="mt-2 text-sm text-slate-400">{t("Record a new operation in Step 1, or pick one (search and filter work, including the archive).")}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={() => setWizardStep(1)}>{t("Go to Step 1")}</button>
              {(['active', 'closed', 'all'] as const).map((f) => (
                <button key={f} type="button" onClick={() => setOpStatusFilter(f)} className={opStatusFilter === f ? btn : secondaryBtn}>
                  {f === 'active' ? t('Active') : f === 'closed' ? t("Archive (closed)") : t('All')}
                </button>
              ))}
            </div>
            <div className="mt-3">
              <input className={field} placeholder={t("Search by number, name, metal, type...")} value={opQuery} onChange={(e) => setOpQuery(e.target.value)} />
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
                  <span className="mt-1 block text-sm text-slate-400">{o.asset_code} &middot; {strategyLabel(o.operation_type, t)} &middot; {day(o.created_at)}</span>
                </button>
              ))}
              {!filteredOperations.length && <p className="text-slate-400">{t("No operations match this search/filter.")}</p>}
            </div>
          </section>
        )}

        {wizardStep === 2 && selected && (
          <section className={`${panel} mt-5 space-y-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700 pb-4">
              <div>
                <h2 className="text-2xl font-semibold">{selected.title}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  #{selected.operation_number} {t("· Created")} {day(selected.created_at)} &middot; {selected.asset_code} &middot;{' '}
                  <span className="text-[#d4b46a]">{strategyLabel(selected.operation_type, t)}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-[#c5a45e]/40 px-3 py-1 text-sm capitalize">{selected.status}</span>
                {entrySaved && <button type="button" className={secondaryBtn} onClick={() => entryPdf(selected)}>{t("Entry PDF")}</button>}
                <button type="button" className={secondaryBtn} onClick={() => operationPdf(selected)}>{t("Transaction PDF")}</button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Eligible capital")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{Number(selected.total_eligible_balance).toLocaleString()} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Closed quantity")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{closedKg.toLocaleString('en-US')} / {baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Remaining quantity")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[#d4b46a]">{remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Extra expenses")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{usd(selected.total_expenses_usd)} {"USD"}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Gross (after commissions)")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{selected.gross_result_usd == null ? '-' : usd(selected.gross_result_usd)} {"USD"}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Net result (after expenses)")}</p>
                <p className={`mt-1 text-lg font-semibold tabular-nums ${(selected.net_result_usd ?? 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {selected.net_result_usd == null ? '-' : usd(selected.net_result_usd)} {"USD"} </p>
              </div>
            </div>

            {snapshots.length === 0 && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                {t("No investor capital was captured in the start snapshot for this operation. Add investors and approve a deposit in")} <strong>{selected.asset_code}</strong> {t("capital first, then record a new operation in Step 1 so profit can be divided.")} </div>
            )}

            {!['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                {t("This operation is")} <strong>{selected.status}</strong>{t(". Use \"Show more tools\" to start it or edit its Step 1 entry.")} </div>
            )}

            {entrySaved && (
              <div className="rounded-lg bg-[#071426] p-3 text-xs text-slate-300">
                <span className="text-[#d4b46a]">{t("Step 1 entry (locked):")}</span>{' '}
                {isPremium ? t("local sell") : t("local buy")} {usd(Number(selected.trade_legs?.localEntryPriceUsdPerKg ?? 0))} {priceUnit(selected.asset_code)},
                {' '}{isPremium ? t("broker buy") : t("broker sell")} {usd(Number(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? 0))} {brokerPriceUnitOf(selected.asset_code, selected.trade_legs)},{' '}{baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {baseLots} {t("lots (")}{r2(baseLots * unitsPerLotOf(selected.asset_code, selected.trade_legs)).toLocaleString('en-US')} {hedgeUnitOf(selected.asset_code, selected.trade_legs)}{t(")")} </div>
            )}

            {editable && !isBank && !isJewelry && ['active', 'closing'].includes(selected.status) && entrySaved && (
              <div className="rounded-lg border border-[#c5a45e]/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">{t("Step 2 — Partial or full closing")}</h3>
                    <p className="text-xs text-slate-400">
                      {t("Record each partial closing or close the entire remaining position. Closed quantity and lots are deducted automatically; net P&L is divided among the investors and posted immediately, with a PDF for every closing.")} </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-300">
                    <p>{t("Closed:")} {closedKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {closedLots} {t("lots")}</p>
                    <p>{t("Remaining:")} {remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {remainingLots} {t("lots")}</p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCloseMode('partial')}
                    className={closeMode === 'partial' ? btn : secondaryBtn}
                  >
                    {t("Partial closing")} </button>
                  <button
                    type="button"
                    onClick={() => setCloseMode('full')}
                    className={closeMode === 'full' ? btn : secondaryBtn}
                  >
                    {t("Close entire remaining position")} </button>
                </div>

                <form onSubmit={(e) => recordPartial(e, closeMode === 'full')} className="mt-3 grid gap-3 sm:grid-cols-3">
                  {closeMode === 'partial' ? (
                    <>
                      <div>
                        <label className={label}>{t("Closed quantity this closing (")}{qtyWord(selected.asset_code)}{t(", default remaining)")}</label>
                        <input className={field} type="number" min="0.000001" step="any" value={tranche.closedQuantityKg} onChange={(e) => setTranche({ ...tranche, closedQuantityKg: e.target.value })} required />
                      </div>
                      <div>
                        <label className={label}>{t("Closed broker lots")} {t(`(min ${activeMeta.step} = ${r2(activeMeta.step * activeMeta.unitsPerLot)} ${activeMeta.hedgeUnit})`)}</label>
                        <input className={field} type="number" min={activeMeta.step} step="any" value={tranche.closedBrokerLots} onChange={(e) => setTranche({ ...tranche, closedBrokerLots: e.target.value })} />
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg bg-[#071426] p-3 text-xs sm:col-span-3">
                      <span className="text-[#d4b46a]">{t("Closing all remaining position:")}</span>{' '}
                      <strong className="tabular-nums">{remainingKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {remainingLots} {t("lots")}</strong>
                      {t(". Extra expenses are deducted once on this final closing.")} </div>
                  )}
                  <div>
                    <label className={label}>{isPremium ? t("Local buy / closing price") : t("Local sell / closing price")} ({priceUnit(selected.asset_code)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder={t("Enter at closing")} value={tranche.localClosingPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? t("Broker sell / closing price") : t("Broker buy / closing price")} ({brokerPriceUnitOf(selected.asset_code, selected.trade_legs)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder={t("Enter at closing")} value={tranche.brokerClosePriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerClosePriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{t("Office / local commission this closing (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localCommissionUsd} onChange={(e) => setTranche({ ...tranche, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Broker commission this closing (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerCommissionUsd} onChange={(e) => setTranche({ ...tranche, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={label}>{t("Note (optional)")}</label>
                    <input className={field} placeholder={`${t('e.g. first')} ${selected.asset_code === 'XAU' ? t('100 grams') : t('30 kg')} ${t('exit')}`} value={tranche.note} onChange={(e) => setTranche({ ...tranche, note: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
                    <button className={btn} disabled={busy || remainingKg <= 0}>
                      {closeMode === 'full'
                        ? t(`Close entire remaining & export PDF (closing #${partials.length + 1})`)
                        : t(`Record partial closing #${partials.length + 1} & export PDF`)}
                    </button>
                    {closeMode === 'partial' && (
                      <button
                        type="button"
                        className={secondaryBtn}
                        disabled={busy}
                        onClick={() => setCloseMode('full')}
                      >
                        {t("Close entire remaining instead")} </button>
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
                <h3 className="font-semibold text-[#d4b46a]">{t("Closing records (")}{partials.length})</h3>
                <p className="mt-1 text-xs text-slate-400">{t("Each closing's net P&L share was posted to investors; open its PDF for the full breakdown and per-investor shares.")}</p>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="text-slate-400">
                      <tr>
                        {trancheColumns(isBank, selected.asset_code, basisOf(selected.trade_legs || selected.bank_hedging_details), t).map((c) => <th key={c} className="p-2">{c}</th>)}
                        <th className="p-2">{t("PDF")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {partials.map((p) => {
                        const netIndex = isBank ? 6 : 7
                        return (
                          <tr key={p.id} className="border-t border-slate-700">
                            {trancheRow(p, isBank, selected.asset_code, t).map((cell, i) => (
                              <td key={i} className={`p-2 ${i === netIndex ? (p.net_after_commissions_usd >= 0 ? 'tabular-nums text-green-400' : 'tabular-nums text-red-400') : i === netIndex + 1 ? 'text-slate-400' : 'tabular-nums'}`}>
                                {cell}
                              </td>
                            ))}
                            <td className="p-2">
                              <button type="button" onClick={() => tranchePdf(p)} className="rounded border border-[#c5a45e]/40 px-2 py-1 text-xs text-[#d4b46a]">{t("PDF")}</button>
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
                  <h3 className="font-semibold text-[#d4b46a]">{t("Finish operation")}</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    {t("Marks the operation closed and captures any extra expenses added after the last closing (investor shares were already posted at each closing).")} </p>
                </div>
                <button className={btn} disabled={busy} onClick={closeOperation}>
                  {t("Close & finalize allocations")} </button>
              </div>
            )}
          </section>
        )}

        {showMoreTools && (
          <>
            <section className={`${panel} mt-6`}>
              <h2 className="text-xl font-semibold text-[#d4b46a]">{t("Other operation types & draft creation")}</h2>
              <p className="mt-1 text-xs text-slate-400">
                {t("For bank hedging (two brokers, global swap), jewelry manufacture, or creating a draft before Step 1. Premium / Discount operations are recorded directly in Step 1 above.")} </p>
              <form onSubmit={createOperation} className="mt-4 grid gap-3 md:grid-cols-2">
                <input className={field} placeholder={t("Operation title")} value={title} onChange={(e) => setTitle(e.target.value)} required />
                <select
                  className={field}
                  value={operationType}
                  onChange={(e) => {
                    setOperationType(e.target.value)
                    setLegs((prev) => ({ ...prev, short: e.target.value !== 'local_purchase_comex' }))
                  }}
                >
                  {opTypes.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                </select>
                <textarea className={field} placeholder={t("Description (optional)")} value={description} onChange={(e) => setDescription(e.target.value)} />
                <div className="grid grid-cols-2 gap-3">
                  <select className={field} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
                    {activeAssets.map((a) => <option key={a.code} value={a.code}>{a.name} ({a.code})</option>)}
                  </select>
                  <input className={field} type="number" min="0.000001" step="any" placeholder={t(`Quantity (${qtyUnit(assetCode)})`)} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                </div>
                <input className={field} type="number" min="0.000001" step="any" placeholder={t(`Valuation price ${priceUnit(assetCode)}`)} value={valuationPrice} onChange={(e) => setValuationPrice(e.target.value)} required />
                <input className={field} placeholder={t("Valuation basis")} value={valuationBasis} onChange={(e) => setValuationBasis(e.target.value)} />
                <button className={`${btn} md:col-span-2`} disabled={busy || !activeAssets.length}>Create draft</button>
              </form>
              <p className="mt-2 text-xs text-slate-500">
                {t("Starting an operation snapshots eligible capital of active investors in the selected asset. Later deposits do not join that operation.")} </p>
            </section>

            <section className={`${panel} mt-6`}>
              <h2 className="text-xl font-semibold text-[#d4b46a]">{t("All operations")}</h2>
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
                      {t("PDF")} </button>
                  </div>
                ))}
                {!operations.length && <p className="text-slate-400">{t("No operations created yet.")}</p>}
              </div>
            </section>

            {selected && (
          <section className={`${panel} mt-6 space-y-6`}>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700 pb-4">
              <div>
                <h2 className="text-2xl font-semibold">{selected.title}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  #{selected.operation_number} &middot; {selected.asset_code} {Number(selected.quantity_used).toLocaleString()} &middot;
                  {' '}{t("valuation")} {usd(selected.valuation_price_usd)} {t("USD/unit ·")}{' '}
                  <span className="text-[#d4b46a]">{strategyLabel(selected.operation_type, t)}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full border border-[#c5a45e]/40 px-3 py-1 text-sm capitalize">{selected.status}</span>
                {entrySaved && <button className={secondaryBtn} onClick={() => entryPdf(selected)}>{t("Export entry PDF")}</button>}
                <button className={secondaryBtn} onClick={() => operationPdf(selected)}>{t("Export transaction PDF")}</button>
                {selected.status === 'draft' && (
                  <button className={secondaryBtn} disabled={busy} onClick={markPlanned}>{t("Mark planned")}</button>
                )}
                {['draft', 'planned'].includes(selected.status) && (
                  <button className={btn} disabled={busy || selected.valuation_price_usd <= 0} onClick={startOperation}>
                    {t("Start & snapshot")} </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Eligible capital")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{Number(selected.total_eligible_balance).toLocaleString()} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Closed quantity")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{closedKg} / {baseKg} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Remaining quantity")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[#d4b46a]">{remainingKg} {qtyUnit(selected.asset_code)}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Extra expenses")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{usd(selected.total_expenses_usd)} {"USD"}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Gross (after commissions)")}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{selected.gross_result_usd == null ? '-' : usd(selected.gross_result_usd)} {"USD"}</p>
              </div>
              <div className="rounded-lg bg-[#071426] p-3">
                <p className="text-slate-400">{t("Net result (after expenses)")}</p>
                <p className={`mt-1 text-lg font-semibold tabular-nums ${(selected.net_result_usd ?? 0) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                  {selected.net_result_usd == null ? '-' : usd(selected.net_result_usd)} {"USD"} </p>
              </div>
            </div>

            {snapshots.length === 0 && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                {t("No investor capital was captured in the start snapshot for this operation. Add investors and approve a deposit in")} <strong>{selected.asset_code}</strong> {t("capital first, then start a new operation so profit can be allocated at closing.")} </div>
            )}

            {editable && !isBank && !isJewelry && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">
                      {t("Step 1 — Entry data (")}{isPremium ? t("Premium: sell local physical, buy broker hedge") : t("Discount: buy local physical, sell broker hedge")})
                    </h3>
                    <p className="text-xs text-slate-400">
                      {t("Record the local")} {isPremium ? 'sell' : 'buy'} {t("entry price, broker")} {isPremium ? 'buy' : 'sell'} {t("entry price, asset quantity and broker lot size when the position opens. Saving exports an entry record PDF with the operation number, name, date and participating investors; closing prices, commissions and profit shares are exported with each partial or full closing below.")} </p>
                  </div>
                  {entryLocked && <span className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-300">{t("Entry locked (closings recorded)")}</span>}
                </div>
                <form onSubmit={saveTradeLegs} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className={label}>{selected?.asset_code === 'XAU' ? t("Gold quantity (grams)") : t(`Asset quantity (${qtyWord(selected?.asset_code || assetCode)})`)}</label>
                    <input className={field} type="number" min="0.000001" step="any" value={legs.physicalQuantityKg} onChange={(e) => setLegs({ ...legs, physicalQuantityKg: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? t("Local sell entry price") : t("Local buy entry price")} ({priceUnit(selected?.asset_code || assetCode)})</label>
                    <input className={field} type="number" min="0" step="any" value={legs.localEntryPriceUsdPerKg} onChange={(e) => setLegs({ ...legs, localEntryPriceUsdPerKg: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>{t("Broker lot size")} {t(`(min ${formMeta.step} = ${r2(formMeta.step * formMeta.unitsPerLot)} ${formMeta.hedgeUnit})`)}</label>
                    <input className={field} type="number" min={formMeta.step} step="any" value={legs.brokerLots} onChange={(e) => setLegs({ ...legs, brokerLots: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div>
                    <label className={label}>{t("Broker lot unit")}</label>
                    <select
                      className={field}
                      value={legs.lotBasis}
                      disabled={entryLocked}
                      onChange={(e) => setLegs((prev) => ({ ...prev, lotBasis: e.target.value as LotBasis }))}
                    >
                      <option value="oz">{t("Ounces (oz) — broker lots")}</option>
                      <option value="metric">{t("Kilograms / grams (kg / g)")}</option>
                    </select>
                  </div>
                  <div>
                    <label className={label}>{isPremium ? t("Broker buy entry price") : t("Broker sell entry price")} ({formMeta.brokerPriceUnit})</label>
                    <input className={field} type="number" min="0" step="any" value={legs.brokerEntryPriceUsdPerOz} onChange={(e) => setLegs({ ...legs, brokerEntryPriceUsdPerOz: e.target.value })} disabled={entryLocked} required />
                  </div>
                  <div className="flex items-end lg:col-span-4">
                    <button className={btn} disabled={busy || entryLocked}>{entrySaved ? 'Update entry data' : t("Save entry data")}</button>
                  </div>
                </form>
                <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-400">{t("Broker hedge size")}</span>
                    <p className="text-sm font-semibold tabular-nums">{num(legs.brokerLots)} {t("lots (")}{entryHedgeUnits.toLocaleString('en-US')} {formMeta.hedgeUnit}{t(")")}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">{t("Equivalent weight")}</span>
                    <p className="text-sm font-semibold tabular-nums">{entryEquivKg} {t("kg")} ({r2(toOunces(entryHedgeUnits, formMeta.hedgeUnit))} {t("oz")})</p>
                  </div>
                  <div>
                    <span className="text-slate-400">{t("Entry status")}</span>
                    <p className={`text-sm font-semibold ${entrySaved ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {entrySaved ? t("Saved — ready for closing") : t("Not saved yet")}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {editable && isBank && (
              <div className="rounded-lg border border-slate-700 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">{t("Bank hedging calculation — two brokers, global swap")}</h3>
                    <p className="text-xs text-slate-400">
                      {t("Broker A gives free swap (no swap applied); Broker B gives/pays the swap globally regardless of whether the position is long or short. Capital used is recorded for reference; net profit = buy/sell profit + global swap - commissions.")} </p>
                  </div>
                </div>
                <form onSubmit={saveBankHedging} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>{t("Free-swap broker")}</label>
                    <input className={field} placeholder={t("e.g. Bank A (free swap)")} value={bank.freeSwapBroker} onChange={(e) => setBank({ ...bank, freeSwapBroker: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Swap broker (gives / pays global swap)")}</label>
                    <input className={field} placeholder={t("e.g. Bank B (swap)")} value={bank.swapBroker} onChange={(e) => setBank({ ...bank, swapBroker: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Broker lot unit")}</label>
                    <select
                      className={field}
                      value={bank.lotBasis}
                      disabled={partials.length > 0}
                      onChange={(e) => setBank((prev) => ({ ...prev, lotBasis: e.target.value as LotBasis }))}
                    >
                      <option value="oz">{t("Ounces (oz) — broker lots")}</option>
                      <option value="metric">{t("Kilograms / grams (kg / g)")}</option>
                    </select>
                  </div>
                  <div>
                    <label className={label}>{t("Broker lots")} {t(`(min ${bankMeta.step} = ${r2(bankMeta.step * bankMeta.unitsPerLot)} ${bankMeta.hedgeUnit})`)}</label>
                    <input className={field} type="number" min={bankMeta.step} step="any" value={bank.brokerLots} onChange={(e) => setBank({ ...bank, brokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Buy / sell profit (USD, signed)")}</label>
                    <input className={field} type="number" step="any" value={bank.buySellProfitUsd} onChange={(e) => setBank({ ...bank, buySellProfitUsd: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{t("Capital used (USD, informational)")}</label>
                    <input className={field} type="number" min="0" step="any" value={bank.capitalUsedUsd} onChange={(e) => setBank({ ...bank, capitalUsedUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Global swap (USD, + received / - paid)")}</label>
                    <input className={field} type="number" step="any" value={bank.swapUsd} onChange={(e) => setBank({ ...bank, swapUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Office / local commission (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={bank.localCommissionUsd} onChange={(e) => setBank({ ...bank, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Broker commission (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={bank.brokerCommissionUsd} onChange={(e) => setBank({ ...bank, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="flex items-end">
                    <button className={`${btn} w-full`} disabled={busy}>{t("Save bank hedging")}</button>
                  </div>
                </form>
                <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <span className="text-slate-400">{t("Hedge size")}</span>
                    <p className="text-sm font-semibold tabular-nums">{bankPreview.hedgeUnits.toLocaleString('en-US')} {bankPreview.hedgeUnit} ({bankPreview.ounces} {t("oz")})</p>
                  </div>
                  <div>
                    <span className="text-slate-400">{t("Buy/sell + global swap")}</span>
                    <p className="text-sm font-semibold tabular-nums">{usd(bankPreview.beforeCommissions)} {"USD"}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">{t("Commissions")}</span>
                    <p className="text-sm font-semibold tabular-nums">{usd(bankPreview.commissions)} {"USD"}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">{t("Net profit (before extra expenses)")}</span>
                    <p className={`text-sm font-semibold tabular-nums ${bankPreview.netProfit - Number(selected.total_expenses_usd) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {usd(bankPreview.netProfit - Number(selected.total_expenses_usd))} {"USD"} </p>
                  </div>
                </div>
                {selected.bank_hedging_details?.netProfitUsd != null && (
                  <p className="mt-2 text-xs text-slate-400">
                    {t("Saved: free-swap broker")} <span className="text-white">{String(selected.bank_hedging_details.freeSwapBroker || '-')}</span>{t(", swap broker")} <span className="text-white">{String(selected.bank_hedging_details.swapBroker || '-')}</span>{t(", buy/sell")} {usd(Number(selected.bank_hedging_details.buySellProfitUsd ?? 0))} {t("+ swap")} {usd(Number(selected.bank_hedging_details.swapUsd ?? 0))} {t("- commissions")} {usd(Number(selected.bank_hedging_details.totalCommissionsUsd ?? 0))} =
                    <span className="text-[#d4b46a]"> {usd(Number(selected.bank_hedging_details.netProfitUsd))} {t("USD net profit")}</span>
                    {' '}{t("(capital used")} {usd(Number(selected.bank_hedging_details.capitalUsedUsd ?? 0))} {t("USD,")}{' '}
                    {(selected.bank_hedging_details.hedgeUnits != null ? Number(selected.bank_hedging_details.hedgeUnits) : Number(selected.bank_hedging_details.hedgeOunces ?? 0)).toLocaleString('en-US')} {hedgeUnitOf(activeAssetCode, selected.bank_hedging_details)}{t(")")} </p>
                )}
              </div>
            )}

            {editable && isBank && ['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-[#c5a45e]/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#d4b46a]">
                      {t("Step 2 — Closing tranches (up to 20)")} </h3>
                    <p className="text-xs text-slate-400">
                      {isBank
                        ? t("Each bank hedging tranche records its own closed lots, capital used, buy/sell profit, global swap and commissions, and exports a PDF.")
                        : t("Enter the closing prices, closed quantity/lots and commissions. Saved entry prices are used automatically; closed quantity is deducted from the remaining operation quantity, P&L is divided and posted to each investor, and a PDF report is exported for every closing.")}
                    </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-300">
                    <p>{t("Closed:")} {isBank ? `${closedLots} lots` : `${closedKg.toLocaleString('en-US')} ${qtyUnit(selected.asset_code)} / ${closedLots} lots`}</p>
                    <p>{t("Remaining:")} {isBank ? `${remainingLots} lots` : `${remainingKg.toLocaleString('en-US')} ${qtyUnit(selected.asset_code)} / ${remainingLots} lots`}</p>
                  </div>
                </div>
                {!isBank && entrySaved && (
                  <div className="mt-3 rounded-lg bg-[#071426] p-3 text-xs text-slate-300">
                    <span className="text-[#d4b46a]">{t("Saved entry:")}</span>{' '}
                    {isPremium ? t("local sell") : t("local buy")} {usd(Number(selected.trade_legs?.localEntryPriceUsdPerKg ?? 0))} {priceUnit(selected.asset_code)},
                    {' '}{isPremium ? t("broker buy") : t("broker sell")} {usd(Number(selected.trade_legs?.brokerEntryPriceUsdPerOz ?? 0))} {brokerPriceUnitOf(selected.asset_code, selected.trade_legs)},{' '}{baseKg.toLocaleString('en-US')} {qtyUnit(selected.asset_code)} / {baseLots} {t("lots (")}{r2(baseLots * unitsPerLotOf(selected.asset_code, selected.trade_legs)).toLocaleString('en-US')} {hedgeUnitOf(selected.asset_code, selected.trade_legs)}{t(")")} </div>
                )}
                {!isBank && !entrySaved && (
                  <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    {t("Step 1 entry data is not saved yet. Click")} <strong>{t("Save entry data")}</strong> {t("in Step 1 above to unlock recording closings. The live calculation below previews results using the entry values currently typed in Step 1.")} </div>
                )}
                {isBank ? (
                  <form onSubmit={(e) => recordPartial(e, false)} className="mt-3 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className={label}>{t("Closed broker lots")} {t(`(min ${activeMeta.step} = ${r2(activeMeta.step * activeMeta.unitsPerLot)} ${activeMeta.hedgeUnit})`)}</label>
                      <input className={field} type="number" min={activeMeta.step} step="any" value={bankTranche.closedBrokerLots} onChange={(e) => setBankTranche({ ...bankTranche, closedBrokerLots: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>{t("Capital used this tranche (USD)")}</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.capitalUsedUsd} onChange={(e) => setBankTranche({ ...bankTranche, capitalUsedUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>{t("Buy / sell profit this tranche (USD, signed)")}</label>
                      <input className={field} type="number" step="any" value={bankTranche.buySellProfitUsd} onChange={(e) => setBankTranche({ ...bankTranche, buySellProfitUsd: e.target.value })} required />
                    </div>
                    <div>
                      <label className={label}>{t("Global swap (USD, + received / - paid)")}</label>
                      <input className={field} type="number" step="any" value={bankTranche.swapUsd} onChange={(e) => setBankTranche({ ...bankTranche, swapUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>{t("Office / local commission (USD)")}</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.localCommissionUsd} onChange={(e) => setBankTranche({ ...bankTranche, localCommissionUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className={label}>{t("Broker commission (USD)")}</label>
                      <input className={field} type="number" min="0" step="any" value={bankTranche.brokerCommissionUsd} onChange={(e) => setBankTranche({ ...bankTranche, brokerCommissionUsd: e.target.value })} />
                    </div>
                    <div className="sm:col-span-3">
                      <label className={label}>{t("Note (optional)")}</label>
                      <input className={field} placeholder={t("e.g. first tranche with swap broker B")} value={bankTranche.note} onChange={(e) => setBankTranche({ ...bankTranche, note: e.target.value })} />
                    </div>
                    <div className="sm:col-span-3">
                      <button className={btn} disabled={busy}>{t("Record tranche #")}{partials.length + 1} {t("& export PDF")}</button>
                    </div>
                  </form>
                ) : (
                <form onSubmit={(e) => recordPartial(e, false)} className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={label}>{t("Closed quantity this closing (")}{qtyWord(selected.asset_code)}{t(", default remaining)")}</label>
                    <input className={field} type="number" min="0.000001" step="any" value={tranche.closedQuantityKg} onChange={(e) => setTranche({ ...tranche, closedQuantityKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{t("Closed broker lots")} {t(`(min ${activeMeta.step} = ${r2(activeMeta.step * activeMeta.unitsPerLot)} ${activeMeta.hedgeUnit})`)}</label>
                    <input className={field} type="number" min={activeMeta.step} step="any" value={tranche.closedBrokerLots} onChange={(e) => setTranche({ ...tranche, closedBrokerLots: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? t("Local buy / closing price") : t("Local sell / closing price")} ({priceUnit(selected.asset_code)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder={t("Enter at closing")} value={tranche.localClosingPriceUsdPerKg} onChange={(e) => setTranche({ ...tranche, localClosingPriceUsdPerKg: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{isPremium ? t("Broker sell / closing price") : t("Broker buy / closing price")} ({brokerPriceUnitOf(selected.asset_code, selected.trade_legs)})</label>
                    <input className={field} type="number" min="0" step="any" placeholder={t("Enter at closing")} value={tranche.brokerClosePriceUsdPerOz} onChange={(e) => setTranche({ ...tranche, brokerClosePriceUsdPerOz: e.target.value })} required />
                  </div>
                  <div>
                    <label className={label}>{t("Office / local commission this closing (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.localCommissionUsd} onChange={(e) => setTranche({ ...tranche, localCommissionUsd: e.target.value })} />
                  </div>
                  <div>
                    <label className={label}>{t("Broker commission this closing (USD)")}</label>
                    <input className={field} type="number" min="0" step="any" value={tranche.brokerCommissionUsd} onChange={(e) => setTranche({ ...tranche, brokerCommissionUsd: e.target.value })} />
                  </div>
                  <div className="sm:col-span-3">
                    <label className={label}>{t("Note (optional)")}</label>
                    <input className={field} placeholder={`${t('e.g. first')} ${selected.asset_code === 'XAU' ? t('100 grams') : t('30 kg')} ${t('exit')}`} value={tranche.note} onChange={(e) => setTranche({ ...tranche, note: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap gap-2 sm:col-span-3">
                    <button className={btn} disabled={busy || !entrySaved || remainingKg <= 0}>{t("Record partial closing #")}{partials.length + 1} {t("& export PDF")}</button>
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busy || !entrySaved || remainingKg <= 0}
                      onClick={() => recordPartial(undefined, true)}
                    >
                      {t("Close entire remaining position & export PDF")} </button>
                  </div>
                </form>
                )}
                {isBank ? (
                  <div className="mt-3 grid gap-2 rounded-lg bg-[#071426] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-slate-400">{t("Hedge size")}</span>
                      <p className="text-sm font-semibold tabular-nums">{bankTranchePreview.hedgeUnits.toLocaleString('en-US')} {bankTranchePreview.hedgeUnit} ({bankTranchePreview.ounces} {t("oz")})</p>
                    </div>
                    <div>
                      <span className="text-slate-400">{t("Buy/sell + global swap - commissions")}</span>
                      <p className="text-sm font-semibold tabular-nums">{usd(bankTranchePreview.beforeCommissions)} - {usd(bankTranchePreview.commissions)}</p>
                    </div>
                    <div>
                      <span className="text-slate-400">{t("Tranche net profit")}</span>
                      <p className={`text-sm font-semibold tabular-nums ${bankTranchePreview.netProfit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {usd(bankTranchePreview.netProfit)} {"USD"} </p>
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
                  <h3 className="font-semibold text-[#d4b46a]">{t("Extra expenses (broker / office / other costs)")}</h3>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {[t("Broker commission"), t("Office commission"), t("Transport / storage"), t("Other expense")].map((preset) => (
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
                  <input className={field} placeholder={t("Description")} value={expDesc} onChange={(e) => setExpDesc(e.target.value)} required />
                  <input className={field} type="number" step="any" min="0.000001" placeholder={t("Amount")} value={expAmount} onChange={(e) => setExpAmount(e.target.value)} required />
                  <select className={field} value={expAsset} onChange={(e) => setExpAsset(e.target.value)}>
                    {activeAssets.map((a) => <option key={a.code} value={a.code}>{a.code}</option>)}
                  </select>
                  <input className={field} type="number" step="any" min="0" placeholder={t("USD valuation")} value={expUsd} onChange={(e) => setExpUsd(e.target.value)} required />
                  <button className={btn} disabled={busy}>{t("Add expense")}</button>
                </form>
                <p className="mt-2 text-xs text-slate-500">
                  {t("These USD valuations are deducted from the gross result at close, on top of the trade-leg / tranche commissions.")} </p>
                {expenses.length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-700 text-sm">
                    {expenses.map((x) => (
                      <li key={x.id} className="flex justify-between py-2">
                        <span>{x.description} ({x.amount} {x.asset_code})</span>
                        <span className="tabular-nums">{usd(x.usd_valuation)} {"USD"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {editable && selected.operation_type === 'jewelry_manufacture' && (
              <div className="rounded-lg border border-slate-700 p-4">
                <h3 className="font-semibold text-[#d4b46a]">{t("Jewelry manufacture details")}</h3>
                <form onSubmit={saveJewelry} className="mt-3 grid gap-2 sm:grid-cols-2 text-sm">
                  <select className={field} value={jewelry.metalAsset} onChange={(e) => setJewelry({ ...jewelry, metalAsset: e.target.value })}>
                    <option value="XAU">{t("Gold (XAU)")}</option>
                    <option value="XAG">{t("Silver (XAG)")}</option>
                  </select>
                  <input className={field} placeholder={t("Purity")} value={jewelry.purity} onChange={(e) => setJewelry({ ...jewelry, purity: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder={t("Weight withdrawn (g)")} value={jewelry.weightWithdrawnGrams} onChange={(e) => setJewelry({ ...jewelry, weightWithdrawnGrams: e.target.value })} required />
                  <input className={field} type="number" step="any" placeholder={t("Labor cost USD/g")} value={jewelry.laborCostPerGramUsd} onChange={(e) => setJewelry({ ...jewelry, laborCostPerGramUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder={t("Sale labor USD/g")} value={jewelry.saleLaborPerGramUsd} onChange={(e) => setJewelry({ ...jewelry, saleLaborPerGramUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder={t("Returned scrap (g)")} value={jewelry.returnedScrapGrams} onChange={(e) => setJewelry({ ...jewelry, returnedScrapGrams: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder={t("Transportation USD")} value={jewelry.transportationUsd} onChange={(e) => setJewelry({ ...jewelry, transportationUsd: e.target.value })} />
                  <input className={field} type="number" step="any" placeholder={t("Commission USD")} value={jewelry.commissionUsd} onChange={(e) => setJewelry({ ...jewelry, commissionUsd: e.target.value })} />
                  <button className={`${btn} sm:col-span-2`} disabled={busy}>{t("Save jewelry details")}</button>
                  {['active', 'closing'].includes(selected.status) && (
                    <div className="flex gap-2 sm:col-span-2">
                      <button type="button" className={`${secondaryBtn} flex-1`} disabled={busy} onClick={() => logJewelryCustody('withdrawal')}>
                        {t("Log custody withdrawal")} </button>
                      <button type="button" className={`${secondaryBtn} flex-1`} disabled={busy} onClick={() => logJewelryCustody('return')}>
                        {t("Log custody return")} </button>
                    </div>
                  )}
                </form>
              </div>
            )}

            {['active', 'closing'].includes(selected.status) && (
              <div className="rounded-lg border border-amber-500/30 p-4">
                <h3 className="font-semibold text-[#d4b46a]">{t("Close operation")}</h3>
                <p className="mt-1 text-sm text-slate-400">
                  {t("Leave gross blank to sum the recorded partial/full closing results (or bank hedging / jewelry result). Extra expenses are deducted automatically to produce the net USD distributed to investors.")} </p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <input
                    className={`${field} max-w-xs`}
                    type="number"
                    step="any"
                    placeholder={t("Manual gross result USD (optional)")}
                    value={closeGross}
                    onChange={(e) => setCloseGross(e.target.value)}
                  />
                  <button className={btn} disabled={busy} onClick={closeOperation}>
                    {t("Close & calculate allocations")} </button>
                </div>
              </div>
            )}

            {snapshots.length > 0 && (
              <div>
                <h3 className="font-semibold text-[#d4b46a]">{t("Start balance snapshots (")}{snapshots.length})</h3>
                <table className="mt-2 w-full text-left text-sm">
                  <thead className="text-slate-400">
                    <tr><th className="p-2">{t("Investor")}</th><th className="p-2">{t("Eligible balance")}</th><th className="p-2">{t("Price USD")}</th><th className="p-2">{t("Eligible value")}</th></tr>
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
                  <h3 className="font-semibold text-[#d4b46a]">{t("Profit / loss allocations")}</h3>
                  {!selected.profit_posted && (
                    <button className={btn} disabled={busy} onClick={approveProfits}>
                      {t("Post allocations to investor accounts")} </button>
                  )}
                  {selected.profit_posted && <span className="text-sm text-emerald-400">{t("Posted")}</span>}
                </div>
                <table className="mt-3 w-full text-left text-sm">
                  <thead className="text-slate-400">
                    <tr><th className="p-2">{t("Investor")}</th><th className="p-2">{t("Eligible")}</th><th className="p-2">{t("Profit / loss USD")}</th><th className="p-2">{t("Status")}</th></tr>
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
                {!allocations.length && <p className="mt-2 text-sm text-slate-400">{t("No allocation rows.")}</p>}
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
