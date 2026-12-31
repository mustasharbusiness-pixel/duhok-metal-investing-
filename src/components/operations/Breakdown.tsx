'use client'

import { useLanguage } from '@/lib/i18n'
import { usd } from '@/lib/dmex'
import { calcLeg, investorShareRows, r2, type Snapshot } from '@/app/admin/operations/calculations'

/** Live P&L calculation preview shown while recording a leg closing. Pulled out of the
 *  operations page since it's a self-contained, purely presentational block. */
export function Breakdown({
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
    <div className="mt-3 space-y-2 rounded-lg bg-brand-navy p-3 text-xs">
      <p className="font-semibold text-brand-gold">{t("Live P&L calculation preview")}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className="text-ink-muted">{t("Total operation")} {short ? 'sale' : 'purchase'} {t("(entry)")}</span>
          <p className="tabular-nums">{entryQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(entryQty * localEntry))} {"USD"}</p>
        </div>
        <div>
          <span className="text-ink-muted">{t("This closing")} {short ? 'sale' : 'purchase'} {t("value")}</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localEntry)} = {usd(r2(closedQty * localEntry))} {"USD"}</p>
        </div>
        <div>
          <span className="text-ink-muted">{t("This closing local")} {short ? t("buy / settlement") : t("sale / proceeds")}</span>
          <p className="tabular-nums">{closedQty.toLocaleString('en-US')} x {usd(localClose)} = {usd(r2(closedQty * localClose))} {"USD"}</p>
        </div>
        <div>
          <span className="text-ink-muted">{t("Local physical result")}</span>
          <p className={`font-semibold tabular-nums ${calc.physical >= 0 ? 'text-status-success' : 'text-status-danger'}`}>
            {usd(calc.physical)} {"USD"} </p>
        </div>
        <div>
          <span className="text-ink-muted">{t("Broker price difference (")}{short ? t("close - entry, long hedge") : t("entry - close, short hedge")})</span>
          <p className="tabular-nums">{diff.toFixed(4)} {calc.brokerPriceUnit} {t("x")} {lots} {t("lots x")} {calc.unitsPerLot} {calc.hedgeUnit}{t("/lot")} ({calc.hedgeUnits.toLocaleString('en-US')} {calc.hedgeUnit} ≈ {r2(calc.ounces)} {t("oz")})</p>
        </div>
        <div>
          <span className="text-ink-muted">{t("Broker hedge result")}</span>
          <p className={`font-semibold tabular-nums ${calc.hedge >= 0 ? 'text-status-success' : 'text-status-danger'}`}>
            {usd(calc.hedge)} {"USD"} </p>
        </div>
        <div>
          <span className="text-ink-muted">{t("Gross before commissions")}</span>
          <p className="text-sm font-semibold tabular-nums">{usd(calc.before)} {"USD"}</p>
        </div>
        <div>
          <span className="text-ink-muted">{t("Net after commissions (")}{usd(calc.commissions)} {t("USD) &")} {finalClosing ? t("extra expenses") : t("no extra expenses yet")}</span>
          <p className={`text-sm font-semibold tabular-nums ${netThis >= 0 ? 'text-status-success' : 'text-status-danger'}`}>
            {usd(netThis)} {"USD"} </p>
        </div>
      </div>
      {snapshots.length > 0 && (
        <div className="overflow-x-auto pt-1">
          <p className="mb-1 text-ink-muted">{t("Investor profit shares for this closing (posted automatically when recorded)")}</p>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-hairline text-ink-muted">
                <th className="p-1">{t("Investor")}</th>
                <th className="p-1">{t("Share %")}</th>
                <th className="p-1 text-right">{t("Profit / loss USD")}</th>
              </tr>
            </thead>
            <tbody>
              {investorShareRows(snapshots, netThis, netThis).map((r, i) => (
                <tr key={i} className="border-b border-hairline-soft">
                  <td className="p-1">{r[0]}</td>
                  <td className="p-1">{r[4]}</td>
                  <td className={`p-1 text-right tabular-nums ${Number(r[5]) >= 0 ? 'text-status-success' : 'text-status-danger'}`}>{r[5]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
