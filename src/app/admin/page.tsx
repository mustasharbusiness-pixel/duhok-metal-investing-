'use client'

import { useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { day, show, usd } from '@/lib/dmex'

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

type RateRow = {
  rate_date: string
  asset_code: string
  price_usd: number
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

function resolveRate(rates: RateRow[], code: string, date: string) {
  const exact = rates.find((r) => r.asset_code === code && r.rate_date === date)
  if (exact) return { price: Number(exact.price_usd), exact: true, fromDate: date }
  const previous = rates
    .filter((r) => r.asset_code === code && r.rate_date <= date)
    .sort((a, b) => b.rate_date.localeCompare(a.rate_date))[0]
  if (previous) return { price: Number(previous.price_usd), exact: false, fromDate: previous.rate_date }
  if (code === "USD") return { price: 1, exact: false, fromDate: null }
  return { price: 0, exact: false, fromDate: null }
}

export default function AdminDashboard() {
  const { t } = useLanguage()
  const router = useRouter()

  const [today, setToday] = useState('')
  const [email, setEmail] = useState('')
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
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      router.replace('/')
      return
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single()

    if (profileError || profile?.role !== 'admin' || profile?.is_active !== true) {
      router.replace('/')
      return
    }

    setEmail(user.email || '')
    const currentDay = day(new Date())
    setToday(currentDay)
    setRateDate((prev) => prev || currentDay)

    const allLedger: LedgerSummaryRow[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error: ledgerError } = await supabase
        .from('investor_asset_ledger')
        .select('asset_code, amount, direction, balance_category')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + 999)
      if (ledgerError) {
        setError(ledgerError.message)
        break
      }
      allLedger.push(...((data || []) as LedgerSummaryRow[]))
      if ((data || []).length < 1000) break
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
  }, [router])

  useEffect(() => {
    void Promise.resolve().then(() => refreshData())
  }, [refreshData])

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

  async function logout() {
    await supabase.auth.signOut()
    router.replace('/')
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
    return (
      <main className="min-h-screen bg-[#071426] p-10 text-white">
        {t("Loading DMEX dashboard...")} </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#071426] text-white">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#c5a45e]/30 px-6 py-5">
        <div>
          <h1 className="text-2xl font-bold tracking-wider text-[#d4b46a]">{t("DMEX")}</h1>
          <p className="text-sm text-slate-400">{t("Investment Portfolio Management")}</p>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-slate-300">{email}</span>

          <button
            onClick={logout}
            className="rounded-lg border border-slate-600 px-4 py-2 text-sm transition hover:border-[#d4b46a]"
          >
            {t("Sign Out")} </button>
        </div>
      </header>

      <section className="mx-auto max-w-7xl p-6 md:p-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-sm font-semibold tracking-widest text-[#d4b46a]">
              {t("ADMINISTRATION")} </p>

            <h2 className="text-3xl font-bold">{t("Admin Dashboard")}</h2>

            <p className="mt-2 text-slate-400">
              {t("Manage investors, assets, operations and withdrawals.")} </p>
          </div>

          <button
            onClick={refreshData}
            className="rounded-lg border border-[#c5a45e]/40 px-4 py-2 text-sm text-[#d4b46a] hover:bg-[#10243b]"
          >
            {t("Refresh Data")} </button>
        </div>

        {error && (
          <div className="mt-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {t("Unable to load some dashboard data:")} {error}
          </div>
        )}

        {rateMessage && (
          <div className="mt-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
            {rateMessage}
          </div>
        )}

        <section className="mt-6 rounded-xl border border-[#c5a45e]/30 bg-[#10243b] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#d4b46a]">
                {t("Total asset value · USD")} </p>
              <p className="mt-2 text-4xl font-bold tabular-nums text-[#d4b46a]">
                ${usd(totalUsdValue)}
              </p>
              <p className="mt-2 text-xs text-slate-400">
                {t("Investor holdings valued at the USD price rates for")} {rateDate} {t("(capital + profit across all asset types).")} </p>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">{t("Price rate date")}</label>
                <input
                  type="date"
                  value={rateDate}
                  onChange={(e) => {
                    setRateDate(e.target.value)
                    setRateEdits({})
                    setRateMessage('')
                  }}
                  className="rounded-lg border border-slate-600 bg-[#071426] px-3 py-2 text-sm text-white"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setRateDate(today)
                  setRateEdits({})
                  setRateMessage('')
                }}
                className="rounded-lg border border-[#c5a45e]/40 px-3 py-2 text-xs text-[#d4b46a] hover:bg-[#17314d]"
              >
                {t("Today")} </button>
            </div>
          </div>

          {savedDates.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">{t("Saved rate days:")}</span>
              {savedDates.slice(0, 12).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setRateDate(d)
                    setRateEdits({})
                    setRateMessage('')
                  }}
                  className={`rounded-full border px-2.5 py-1 tabular-nums ${
                    d === rateDate
                      ? 'border-[#d4b46a] bg-[#17314d] text-[#d4b46a]'
                      : 'border-slate-700 text-slate-300 hover:border-[#c5a45e]/50'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-700 text-xs uppercase tracking-wide text-slate-400">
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
                  <tr key={row.code} className="border-b border-slate-800/80">
                    <td className="p-2">
                      <span className="font-semibold text-[#d4b46a]">{row.code}</span>
                      <span className="ml-2 text-slate-400">{row.name}</span>
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {show(row.quantity, row.code)} {row.unit}
                    </td>
                    <td className="p-2 text-right tabular-nums text-slate-300">
                      {show(row.capital, row.code)}
                    </td>
                    <td className="p-2 text-right tabular-nums text-slate-300">
                      {show(row.profit, row.code)}
                    </td>
                    <td className="p-2 text-right tabular-nums text-slate-300">
                      ${usd(row.rate)} / {row.unit}
                      {!row.exactRate && row.rateFrom && (
                        <span className="ml-1 text-[10px] text-amber-300" title={t(`Carried from ${row.rateFrom}`)}>
                          ({row.rateFrom})
                        </span>
                      )}
                      {!row.exactRate && !row.rateFrom && row.code !== "USD" && (
                        <span className="ml-1 text-[10px] text-amber-300">{t("no rate")}</span>
                      )}
                    </td>
                    <td className="p-2 text-right font-semibold tabular-nums text-emerald-400">
                      ${usd(row.valueUsd)}
                    </td>
                  </tr>
                ))}
                {!valuationRows.length && (
                  <tr>
                    <td colSpan={6} className="p-3 text-slate-400">
                      {t("No assets or investor holdings recorded yet.")} </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#c5a45e]/30 font-semibold">
                  <td className="p-2" colSpan={5}>
                    {t("Total all assets (USD)")} </td>
                  <td className="p-2 text-right tabular-nums text-[#d4b46a]">
                    ${usd(totalUsdValue)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="mt-6 border-t border-slate-700 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#d4b46a]">
                  {t("Daily USD price rates for")} {rateDate}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {t("Enter price per unit (XAG: USD/kg, XAU: USD/g, USD: 1, IQD: USD per IQD). Clear a field to remove that day's rate.")} </p>
              </div>
              <button
                type="button"
                onClick={saveRates}
                disabled={savingRates || !activeAssets.length}
                className="rounded-lg border border-[#c5a45e]/50 px-4 py-2 text-xs font-semibold text-[#d4b46a] hover:bg-[#17314d] disabled:opacity-50"
              >
                {savingRates ? 'Saving...' : t("Save rates for this day")}
              </button>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {activeAssets.map((asset) => (
                <div key={asset.code}>
                  <label className="mb-1 block text-xs text-slate-400">
                    {asset.code} {t("· USD per")} {asset.short_unit}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={rateDrafts[asset.code] ?? ''}
                    onChange={(e) =>
                      setRateEdits((prev) => ({ ...prev, [asset.code]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-600 bg-[#071426] px-3 py-2 text-sm tabular-nums text-white"
                  />
                </div>
              ))}
            </div>
          </div>
        </section>

        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => (
            <button
              key={card.title}
              onClick={() => router.push(card.path)}
              className="rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-6 text-left transition hover:-translate-y-1 hover:border-[#d4b46a] hover:bg-[#17314d]"
            >
              <p className="text-sm text-slate-400">{card.title}</p>

              <p className="mt-3 text-4xl font-bold text-[#d4b46a]">{card.value}</p>

              <p className="mt-3 text-sm text-slate-400">{card.description}</p>

              <p className="mt-5 text-xs font-semibold text-[#d4b46a]">{t("OPEN SECTION ->")}</p>
            </button>
          ))}
        </div>

        <div className="mt-10 rounded-xl border border-[#c5a45e]/20 bg-[#10243b] p-6">
          <h3 className="text-lg font-semibold text-[#d4b46a]">{t("Portfolio Management")}</h3>

          <p className="mt-2 text-sm leading-6 text-slate-400">
            {t("Manage investor capital, record operations, monitor hedging positions, review profit allocations and control withdrawal requests.")} </p>

          <div className="mt-4 flex gap-3">
            <button
              onClick={() => router.push('/admin/deposits')}
              className="rounded-lg border border-[#c5a45e]/40 px-5 py-3 text-sm text-[#d4b46a] hover:bg-[#10243b]"
            >
              {t("Review Deposit Requests")} </button>
            <button
              onClick={() => router.push('/admin/withdrawals')}
              className="rounded-lg border border-[#c5a45e]/40 px-5 py-3 text-sm text-[#d4b46a] hover:bg-[#10243b]"
            >
              {t("Review Withdrawal Requests")} </button>
          </div>
        </div>
      </section>
    </main>
  )
}
