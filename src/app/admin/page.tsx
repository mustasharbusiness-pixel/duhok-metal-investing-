'use client'

import { useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, fetchAllPages, resolveRate, show, usd, type RateRow } from '@/lib/dmex'
import { useAdminSession } from '@/lib/adminSession'
import { Button } from '@/components/ui/Button'
import { Card, StatCard } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { ErrorBanner, SuccessBanner } from '@/components/ui/Banner'
import { SectionLoading } from '@/components/ui/LoadingState'
import { AllocationDonut } from '@/components/charts/AllocationDonut'
import { ASSET_COLORS } from '@/lib/assetColors'

type DashboardCounts = {
  investors: number
  assets: number
  operations: number
  pendingDeposits: number
  pendingWithdrawals: number
}

type AssetMeta = {
  code: string
  name: string
  short_unit: string
  is_active: boolean
}

type LedgerSummaryRow = {
  asset_code: string
  amount: number
  direction: 'increase' | 'decrease'
  balance_category: 'capital' | 'profit'
}

const initialCounts: DashboardCounts = {
  investors: 0,
  assets: 0,
  operations: 0,
  pendingDeposits: 0,
  pendingWithdrawals: 0,
}

export default function AdminDashboard() {
  const { t } = useLanguage()
  const router = useRouter()
  const { session } = useAdminSession()

  const [today, setToday] = useState('')
  const [loading, setLoading] = useState(true)
  const [counts, setCounts] = useState(initialCounts)
  const [error, setError] = useState('')
  const [assets, setAssets] = useState<AssetMeta[]>([])
  const [ledgerRows, setLedgerRows] = useState<LedgerSummaryRow[]>([])
  const [rates, setRates] = useState<RateRow[]>([])
  const [rateDate, setRateDate] = useState('')
  const [rateEdits, setRateEdits] = useState<Record<string, string>>({})
  const [savingRates, setSavingRates] = useState(false)
  const [rateMessage, setRateMessage] = useState('')

  const refreshData = useCallback(async () => {
    const currentDay = day(new Date())
    setToday(currentDay)
    setRateDate((prev) => prev || currentDay)

    let allLedger: LedgerSummaryRow[] = []
    try {
      allLedger = await fetchAllPages<LedgerSummaryRow>((from, to) =>
        supabase
          .from('investor_asset_ledger')
          .select('asset_code, amount, direction, balance_category')
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      )
    } catch (ledgerError) {
      setError(ledgerError instanceof Error ? ledgerError.message : String(ledgerError))
    }

    const [assetsResult, investorsResult, operationsResult, depositsResult, withdrawalsResult, ratesResult] =
      await Promise.all([
        supabase.from('assets').select('code, name, short_unit, is_active').order('code'),
        supabase
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('role', 'investor')
          .eq('is_active', true),
        supabase.from('operations').select('id', { count: 'exact', head: true }),
        supabase
          .from('deposit_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        supabase
          .from('withdrawal_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        supabase
          .from('daily_price_rates')
          .select('rate_date, asset_code, price_usd')
          .order('rate_date', { ascending: false }),
      ])

    const queryError =
      assetsResult.error ||
      investorsResult.error ||
      operationsResult.error ||
      depositsResult.error ||
      withdrawalsResult.error ||
      ratesResult.error

    if (queryError) {
      setError(queryError.message)
    }

    const assetRows = (assetsResult.data as AssetMeta[]) || []
    setAssets(assetRows)
    setLedgerRows(allLedger)
    setRates((ratesResult.data as RateRow[]) || [])

    setCounts({
      investors: investorsResult.count ?? 0,
      assets: assetRows.filter((a) => a.is_active).length,
      operations: operationsResult.count ?? 0,
      pendingDeposits: depositsResult.count ?? 0,
      pendingWithdrawals: withdrawalsResult.count ?? 0,
    })

    setLoading(false)
  }, [])

  useEffect(() => {
    if (session) void Promise.resolve().then(() => refreshData())
  }, [session, refreshData])

  const activeAssets = useMemo(() => assets.filter((a) => a.is_active), [assets])

  const assetTotals = useMemo(() => {
    const map = new Map<string, { capital: number; profit: number; total: number }>()
    for (const row of ledgerRows) {
      const current = map.get(row.asset_code) || { capital: 0, profit: 0, total: 0 }
      const signed = (row.direction === 'increase' ? 1 : -1) * Number(row.amount || 0)
      if (row.balance_category === 'capital') current.capital += signed
      else current.profit += signed
      current.total += signed
      map.set(row.asset_code, current)
    }
    return map
  }, [ledgerRows])

  const valuationRows = useMemo(() => {
    const codes = new Set<string>([...activeAssets.map((a) => a.code), ...assetTotals.keys()])
    const rows = [...codes].sort().map((code) => {
      const meta = assets.find((a) => a.code === code)
      const totals = assetTotals.get(code) || { capital: 0, profit: 0, total: 0 }
      const rate = resolveRate(rates, code, rateDate)
      return {
        code,
        name: meta?.name || code,
        unit: meta?.short_unit || code,
        quantity: totals.total,
        capital: totals.capital,
        profit: totals.profit,
        rate: rate.price,
        exactRate: rate.exact,
        rateFrom: rate.fromDate,
        valueUsd: totals.total * rate.price,
      }
    })
    return rows
  }, [activeAssets, assets, assetTotals, rates, rateDate])

  const totalUsdValue = useMemo(
    () => Number(valuationRows.reduce((sum, r) => sum + r.valueUsd, 0).toFixed(2)),
    [valuationRows],
  )

  const allocationSlices = useMemo(
    () =>
      valuationRows
        .filter((r) => r.valueUsd > 0)
        .map((r) => ({
          code: r.code,
          label: `${r.code} · ${r.name}`,
          value: r.valueUsd,
          color: ASSET_COLORS[r.code] || '#9ca3af',
        })),
    [valuationRows],
  )

  const savedDates = useMemo(
    () => [...new Set(rates.map((r) => r.rate_date))].sort().reverse(),
    [rates],
  )

  const defaultRateDrafts = useMemo(() => {
    const drafts: Record<string, string> = {}
    for (const asset of activeAssets) {
      const resolved = resolveRate(rates, asset.code, rateDate)
      drafts[asset.code] = resolved.price > 0 ? String(resolved.price) : ''
    }
    return drafts
  }, [activeAssets, rates, rateDate])

  const rateDrafts = useMemo(
    () => ({ ...defaultRateDrafts, ...rateEdits }),
    [defaultRateDrafts, rateEdits],
  )

  async function saveRates() {
    setSavingRates(true)
    setError('')
    setRateMessage('')
    const payload: Record<string, string> = {}
    for (const [code, raw] of Object.entries(rateDrafts)) {
      const amount = Number(raw)
      payload[code] = raw.trim() !== '' && Number.isFinite(amount) && amount > 0 ? String(amount) : ''
    }
    const { data, error: rpcError } = await supabase.rpc('save_daily_price_rates', {
      p_rate_date: rateDate,
      p_rates: payload,
    })
    if (rpcError) {
      setError(rpcError.message)
    } else {
      setRateMessage(`${t("Saved")} ${data ?? 0} ${t("USD price rate(s) for")} ${rateDate}.`)
      setRateEdits({})
      await refreshData()
    }
    setSavingRates(false)
  }

  const cards = [
    {
      title: 'Investors',
      value: counts.investors,
      description: t("Active investor accounts"),
      path: '/admin/investors',
    },
    {
      title: 'Assets',
      value: counts.assets,
      description: t("Active registered assets"),
      path: '/admin/assets',
    },
    {
      title: t("Operations"),
      value: counts.operations,
      description: t("All recorded operations"),
      path: '/admin/operations',
    },
    {
      title: t("Pending deposits"),
      value: counts.pendingDeposits,
      description: t("Deposits awaiting review"),
      path: '/admin/deposits',
    },
    {
      title: 'Withdrawals',
      value: counts.pendingWithdrawals,
      description: t("Requests awaiting review"),
      path: '/admin/withdrawals',
    },
    {
      title: t("Fund custody"),
      value: '↗',
      description: t("Vault ledger & reconciliation"),
      path: '/admin/custody',
    },
    {
      title: t("Audit log"),
      value: '↗',
      description: t("Immutable action history"),
      path: '/admin/audit',
    },
  ]

  if (loading) {
    return <SectionLoading label={t("Loading DMEX dashboard...")} />
  }

  return (
    <div className="p-6 md:p-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-sm font-semibold tracking-widest text-brand-gold">
            {t("ADMINISTRATION")} </p>

          <h2 className="text-3xl font-bold">{t("Admin Dashboard")}</h2>

          <p className="mt-2 text-ink-muted">
            {t("Manage investors, assets, operations and withdrawals.")} </p>
        </div>

        <Button variant="secondary" onClick={refreshData}>
          {t("Refresh Data")}
        </Button>
      </div>

      {error && (
        <div className="mt-6">
          <ErrorBanner>{t("Unable to load some dashboard data:")} {error}</ErrorBanner>
        </div>
      )}

      {rateMessage && (
        <div className="mt-6">
          <SuccessBanner>{rateMessage}</SuccessBanner>
        </div>
      )}

      <Card className="mt-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-brand-gold">
              {t("Total asset value · USD")} </p>
            <p className="mt-2 text-4xl font-bold tabular-nums text-brand-gold">
              ${usd(totalUsdValue)}
            </p>
            <p className="mt-2 text-xs text-ink-muted">
              {t("Investor holdings valued at the USD price rates for")} {rateDate} {t("(capital + profit across all asset types).")} </p>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs text-ink-muted">{t("Price rate date")}</label>
              <Input
                type="date"
                value={rateDate}
                onChange={(e) => {
                  setRateDate(e.target.value)
                  setRateEdits({})
                  setRateMessage('')
                }}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setRateDate(today)
                setRateEdits({})
                setRateMessage('')
              }}
            >
              {t("Today")}
            </Button>
          </div>
        </div>

        {savedDates.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-ink-muted">{t("Saved rate days:")}</span>
            {savedDates.slice(0, 12).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setRateDate(d)
                  setRateEdits({})
                  setRateMessage('')
                }}
                className={`rounded-full border px-2.5 py-1 tabular-nums transition ${
                  d === rateDate
                    ? 'border-brand-gold bg-brand-surface-hover text-brand-gold'
                    : 'border-hairline text-ink-soft hover:border-brand-gold-dark/50'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        )}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-hairline text-xs uppercase tracking-wide text-ink-muted">
              <tr>
                <th className="p-2">{t("Asset")}</th>
                <th className="p-2 text-right">{t("Total quantity")}</th>
                <th className="p-2 text-right">{t("Capital")}</th>
                <th className="p-2 text-right">{t("Profit")}</th>
                <th className="p-2 text-right">{t("USD rate / unit")}</th>
                <th className="p-2 text-right">{t("Value (USD)")}</th>
              </tr>
            </thead>
            <tbody>
              {valuationRows.map((row) => (
                <tr key={row.code} className="border-b border-hairline-soft/80">
                  <td className="p-2">
                    <span className="font-semibold text-brand-gold">{row.code}</span>
                    <span className="ml-2 text-ink-muted">{row.name}</span>
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {show(row.quantity, row.code)} {row.unit}
                  </td>
                  <td className="p-2 text-right tabular-nums text-ink-soft">
                    {show(row.capital, row.code)}
                  </td>
                  <td className="p-2 text-right tabular-nums text-ink-soft">
                    {show(row.profit, row.code)}
                  </td>
                  <td className="p-2 text-right tabular-nums text-ink-soft">
                    ${usd(row.rate)} / {row.unit}
                    {!row.exactRate && row.rateFrom && (
                      <span className="ml-1 text-[10px] text-status-warning" title={t(`Carried from ${row.rateFrom}`)}>
                        ({row.rateFrom})
                      </span>
                    )}
                    {!row.exactRate && !row.rateFrom && row.code !== "USD" && (
                      <span className="ml-1 text-[10px] text-status-warning">{t("no rate")}</span>
                    )}
                  </td>
                  <td className="p-2 text-right font-semibold tabular-nums text-status-success">
                    ${usd(row.valueUsd)}
                  </td>
                </tr>
              ))}
              {!valuationRows.length && (
                <tr>
                  <td colSpan={6} className="p-3 text-ink-muted">
                    {t("No assets or investor holdings recorded yet.")} </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-brand-gold-dark/30 font-semibold">
                <td className="p-2" colSpan={5}>
                  {t("Total all assets (USD)")} </td>
                <td className="p-2 text-right tabular-nums text-brand-gold">
                  ${usd(totalUsdValue)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="mt-6 border-t border-hairline pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-brand-gold">
                {t("Daily USD price rates for")} {rateDate}
              </h3>
              <p className="mt-1 text-xs text-ink-muted">
                {t("Enter price per unit (XAG: USD/kg, XAU: USD/g, USD: 1, IQD: USD per IQD). Clear a field to remove that day's rate.")} </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={saveRates}
              loading={savingRates}
              disabled={!activeAssets.length}
            >
              {t("Save rates for this day")}
            </Button>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {activeAssets.map((asset) => (
              <div key={asset.code}>
                <label className="mb-1 block text-xs text-ink-muted">
                  {asset.code} {t("· USD per")} {asset.short_unit}
                </label>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0"
                  className="tabular-nums"
                  value={rateDrafts[asset.code] ?? ''}
                  onChange={(e) =>
                    setRateEdits((prev) => ({ ...prev, [asset.code]: e.target.value }))
                  }
                />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card className="mt-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-gold">
          {t("Fund allocation by asset")}
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          {t("Share of total fund value (USD) held in each asset, at the price rates for")} {rateDate}.
        </p>
        <div className="mt-5">
          <AllocationDonut slices={allocationSlices} centerLabel={t("Total")} />
        </div>
      </Card>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <StatCard
            key={card.title}
            label={card.title}
            value={card.value}
            description={card.description}
            onClick={() => router.push(card.path)}
          />
        ))}
      </div>

      <Card className="mt-10">
        <h3 className="text-lg font-semibold text-brand-gold">{t("Portfolio Management")}</h3>

        <p className="mt-2 text-sm leading-6 text-ink-muted">
          {t("Manage investor capital, record operations, monitor hedging positions, review profit allocations and control withdrawal requests.")} </p>

        <div className="mt-4 flex gap-3">
          <Button variant="secondary" onClick={() => router.push('/admin/deposits')}>
            {t("Review Deposit Requests")}
          </Button>
          <Button variant="secondary" onClick={() => router.push('/admin/withdrawals')}>
            {t("Review Withdrawal Requests")}
          </Button>
        </div>
      </Card>
    </div>
  )
}
