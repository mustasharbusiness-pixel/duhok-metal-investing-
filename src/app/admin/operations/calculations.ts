// Pure types, constants and calculation/formatting helpers for the Operations page.
// Extracted from the page component so the P&L math, payload builders and PDF-row
// builders can be read, reused and reasoned about independently of the UI. Nothing
// in this file depends on React or Supabase — it only transforms plain data.
import { usd } from '@/lib/dmex'

export type Asset = { code: string; name: string; unit: string; is_active: boolean }
export type Operation = {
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
export type Expense = { id: string; description: string; amount: number; asset_code: string; usd_valuation: number }
export type Snapshot = {
  id: string
  investor_id: string
  asset_code: string
  eligible_balance: number
  valuation_price_usd: number
  eligible_value_usd: number
  profiles?: { full_name: string | null; email: string | null }[] | null
}
export type Allocation = {
  id: string
  investor_id: string
  eligible_asset_code: string
  eligible_balance: number
  profit_usd: number
  status: string
  posted_at: string | null
  profiles?: { full_name: string | null; email: string | null }[] | null
}
export type PartialClosing = {
  id: string
  tranche_number: number
  net_after_commissions_usd: number
  note: string | null
  details: Record<string, unknown> | null
  created_at: string
}

export type LotBasis = 'oz' | 'metric'

export type LegForm = {
  short: boolean
  lotBasis: LotBasis
  physicalQuantityKg: string
  localEntryPriceUsdPerKg: string
  brokerLots: string
  brokerEntryPriceUsdPerOz: string
}
export type TrancheForm = {
  closedQuantityKg: string
  closedBrokerLots: string
  localClosingPriceUsdPerKg: string
  brokerClosePriceUsdPerOz: string
  localCommissionUsd: string
  brokerCommissionUsd: string
  note: string
}
export type JewelryForm = {
  metalAsset: string
  purity: string
  weightWithdrawnGrams: string
  laborCostPerGramUsd: string
  saleLaborPerGramUsd: string
  returnedScrapGrams: string
  transportationUsd: string
  commissionUsd: string
}
export type BankHedgingForm = {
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
export type BankTrancheForm = {
  closedBrokerLots: string
  capitalUsedUsd: string
  buySellProfitUsd: string
  swapUsd: string
  localCommissionUsd: string
  brokerCommissionUsd: string
  note: string
}

export const opTypes = [
  ['local_sale_comex', 'Premium — sell local physical + buy broker hedge'],
  ['local_purchase_comex', 'Discount — buy local physical + sell broker hedge'],
  ['jewelry_manufacture', 'Jewelry manufacture'],
  ['bank_hedging', 'Bank hedging'],
] as const

// Two broker lot bases, one identical P&L formula:
// hedge P/L = broker price difference x (lots x unitsPerLot), with broker price
// quoted in brokerPriceUnit (USD per hedgeUnit).
//   oz:     XAG 1.0 lot = 5,000 oz (step 0.01 = 50 oz), XAU 1.0 lot = 100 oz (step 0.001 = 0.1 oz), USD/oz
//   metric: 1.0 lot = 1 kg (1,000 g) for BOTH XAG and XAU (step 0.001 = 1 g), broker price USD/kg
export const hedgeMeta = (assetCode: string, basis: LotBasis = 'oz') =>
  basis === 'metric'
    ? {
        basis: 'metric' as LotBasis,
        step: 0.001,
        unitsPerLot: 1,
        hedgeUnit: 'kg',
        brokerPriceUnit: 'USD/kg',
        gramsPerUnit: 1000,
      }
    : {
        basis: 'oz' as LotBasis,
        step: assetCode === 'XAU' ? 0.001 : 0.01,
        unitsPerLot: assetCode === 'XAU' ? 100 : 5000,
        hedgeUnit: 'oz',
        brokerPriceUnit: 'USD/oz',
        gramsPerUnit: 31.1034768,
      }
export const detailValue = (d: unknown, key: string) =>
  d && typeof d === 'object' ? (d as Record<string, unknown>)[key] : undefined
export const basisOf = (d?: unknown): LotBasis => (detailValue(d, 'lotBasis') === 'metric' ? 'metric' : 'oz')
export const unitsPerLotOf = (assetCode: string, d?: unknown) => {
  const v = detailValue(d, 'unitsPerLot')
  return v != null ? Number(v) : hedgeMeta(assetCode, basisOf(d)).unitsPerLot
}
export const hedgeUnitOf = (assetCode: string, d?: unknown) =>
  String(detailValue(d, 'hedgeUnit') ?? hedgeMeta(assetCode, basisOf(d)).hedgeUnit)
export const brokerPriceUnitOf = (assetCode: string, d?: unknown) =>
  String(detailValue(d, 'brokerPriceUnit') ?? hedgeMeta(assetCode, basisOf(d)).brokerPriceUnit)
export const toOunces = (units: number, unit: string) =>
  unit === 'oz' ? units : unit === 'kg' ? units * 32.1507466 : units / 31.1034768
// Gold physical quantities and local prices are in grams / USD per gram;
// silver physical quantities and local prices are in kilograms / USD per kg.
export const qtyUnit = (assetCode: string) => (assetCode === 'XAU' ? 'g' : 'kg')
export const qtyWord = (assetCode: string) => (assetCode === 'XAU' ? 'grams' : 'kg')
export const priceUnit = (assetCode: string) => `USD/${qtyUnit(assetCode)}`
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const num = (v: string) => (v.trim() === '' ? 0 : Number(v))
export const errorMessage = (e: unknown, fallback: string) => {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message?: unknown }).message === 'string') {
    return (e as { message: string }).message
  }
  return e instanceof Error ? e.message : fallback
}

export function calcLeg(args: {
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

export const emptyLegs: LegForm = {
  short: true,
  lotBasis: 'oz',
  physicalQuantityKg: '',
  localEntryPriceUsdPerKg: '',
  brokerLots: '0.01',
  brokerEntryPriceUsdPerOz: '',
}
export const emptyTranche: TrancheForm = {
  closedQuantityKg: '',
  closedBrokerLots: '0',
  localClosingPriceUsdPerKg: '',
  brokerClosePriceUsdPerOz: '',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
  note: '',
}
export const emptyJewelry: JewelryForm = {
  metalAsset: 'XAU',
  purity: '',
  weightWithdrawnGrams: '',
  laborCostPerGramUsd: '0',
  saleLaborPerGramUsd: '0',
  returnedScrapGrams: '0',
  transportationUsd: '0',
  commissionUsd: '0',
}
export const emptyBank: BankHedgingForm = {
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
export const emptyBankTranche: BankTrancheForm = {
  closedBrokerLots: '0',
  capitalUsedUsd: '0',
  buySellProfitUsd: '',
  swapUsd: '0',
  localCommissionUsd: '0',
  brokerCommissionUsd: '0',
  note: '',
}

export function legPayload(form: LegForm) {
  return {
    short: form.short,
    lotBasis: form.lotBasis,
    physicalQuantityKg: Number(form.physicalQuantityKg),
    localEntryPriceUsdPerKg: Number(form.localEntryPriceUsdPerKg),
    brokerLots: num(form.brokerLots),
    brokerEntryPriceUsdPerOz: num(form.brokerEntryPriceUsdPerOz),
  }
}

export function tranchePayload(form: TrancheForm, short: boolean, fullClose: boolean) {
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

export function numericFields(form: Record<string, string>) {
  const result: Record<string, number | string> = {}
  for (const [k, v] of Object.entries(form)) {
    result[k] = k !== 'hedgeDirection' && k !== 'metalAsset' && k !== 'purity' && v !== '' ? Number(v) : v
  }
  return result
}

export function calcBank(args: {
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

export function bankPayload(form: BankHedgingForm) {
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

export function bankTranchePayload(form: BankTrancheForm) {
  return {
    closedBrokerLots: num(form.closedBrokerLots),
    capitalUsedUsd: num(form.capitalUsedUsd),
    buySellProfitUsd: num(form.buySellProfitUsd),
    swapUsd: num(form.swapUsd),
    localCommissionUsd: num(form.localCommissionUsd),
    brokerCommissionUsd: num(form.brokerCommissionUsd),
  }
}

export function strategyLabel(type: string, tr: (s: string) => string) {
  if (type === 'local_sale_comex') return tr("Premium (sell physical / buy hedge)")
  if (type === 'local_purchase_comex') return tr("Discount (buy physical / sell hedge)")
  if (type === 'bank_hedging') return tr("Bank hedging (two brokers / global swap)")
  if (type === 'jewelry_manufacture') return tr("Jewelry manufacture")
  return type.replaceAll('_', ' ')
}

export function trancheColumns(isBank: boolean, assetCode: string, basis: LotBasis, tr: (s: string) => string): string[] {
  const lotHead = tr(`Lots (${hedgeMeta(assetCode, basis).hedgeUnit})`)
  return isBank
    ? ['#', lotHead, tr("Capital used"), tr("Buy/sell profit"), tr("Global swap"), tr("Commissions"), tr("Net USD"), tr("Note")]
    : ['#', tr("Type"), tr(`Qty (${qtyUnit(assetCode)})`), lotHead, tr("Local P/L"), tr("Hedge P/L"), tr("Commissions"), tr("Net USD"), tr("Note")]
}

export function trancheRow(p: PartialClosing, isBank: boolean, assetCode: string, tr: (s: string) => string): (string | number)[] {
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

export function investorName(s: Snapshot) {
  return s.profiles?.[0]?.full_name?.trim() || s.profiles?.[0]?.email || s.investor_id
}

export function investorShareRows(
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

export const investorShareColumns = (tr: (s: string) => string) => {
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

export const policyNote = (tr: (s: string) => string) =>
  tr("Investor shares follow the Start & snapshot policy: eligible capital of each active investor in the operation asset at start, valued at the operation USD valuation price. Deposits or withdrawals after start do not change this operation's shares.")
