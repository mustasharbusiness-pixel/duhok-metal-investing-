'use client'

import { te, useLanguage } from '@/lib/i18n'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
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
import { useAdminSession } from '@/lib/adminSession'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { ErrorBanner } from '@/components/ui/Banner'
import { FullScreenLoading, SectionLoading, EmptyState } from '@/components/ui/LoadingState'
import { ActiveBadge } from '@/components/ui/Badge'

type Investor = {
  id: string
  email: string | null
  full_name: string | null
  role: string
  is_active: boolean
  created_at: string
}

function InvestorProfileContent() {
  const { t } = useLanguage()
  const router = useRouter()
  const params = useParams()
  const id = params.id as string
  const { session } = useAdminSession()

  const [investor, setInvestor] = useState<Investor | null>(null)
  const [entries, setEntries] = useState<LedgerEntry[]>([])
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([])
  const [aiInput, setAiInput] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [adjust, setAdjust] = useState<Record<string, {
    open: boolean
    direction: 'increase' | 'decrease'
    amount: string
    description: string
    loading: boolean
    error: string
    message: string
  }>>({})

  const emptyAdjust = (): {
    open: boolean
    direction: 'increase' | 'decrease'
    amount: string
    description: string
    loading: boolean
    error: string
    message: string
  } => ({ open: false, direction: 'increase', amount: '', description: '', loading: false, error: '', message: '' })

  const adjustRef = useRef(adjust)
  adjustRef.current = adjust
  const adjustCapitalRef = useRef<((assetCode: string) => Promise<void>) | null>(null)

  const loadData = useCallback(async () => {
    try {
      const { data, error: profileError } = await supabase
        .from('profiles')
        .select('id, email, full_name, role, is_active, created_at')
        .eq('id', id)
        .eq('role', 'investor')
        .single()

      if (profileError || !data) {
        setError(profileError?.message || t("Investor not found."))
        setLoading(false)
        return
      }

      setInvestor(data)
      setStatementDate((current) => current || day(new Date()))

      const [rows, requestRows] = await Promise.all([
        loadAllLedgerEntries(id),
        supabase
          .from('withdrawal_requests')
          .select('id, investor_id, withdrawal_type, asset_code, amount, note, status, admin_note, payment_reference, created_at, processed_at, paid_at')
          .eq('investor_id', id)
          .order('created_at', { ascending: false })
          .limit(50),
      ])
      setEntries(rows)
      if (requestRows.error) setError(requestRows.error.message)
      setWithdrawals((requestRows.data as WithdrawalRequest[]) || [])
    } catch {
      setError(t("Unable to load investor profile."))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  useEffect(() => {
    if (id && session) void loadData()
  }, [id, session, loadData])

  const adjustCapital = useCallback(async (assetCode: string) => {
    const state = adjustRef.current[assetCode] || emptyAdjust()
    if (state.loading) return
    setAdjust((prev) => ({
      ...prev,
      [assetCode]: { ...prev[assetCode], loading: true, error: '', message: '' },
    }))

    try {
      const { error: rpcError } = await supabase.rpc('adjust_investor_capital', {
        p_investor_id: id,
        p_asset_code: assetCode,
        p_amount: Number(state.amount),
        p_direction: state.direction,
        p_description: state.description || null,
      })
      if (rpcError) throw rpcError

      setAdjust((prev) => ({
        ...prev,
        [assetCode]: {
          ...prev[assetCode],
          loading: false,
          amount: '',
          description: '',
          message: `Capital ${state.direction} recorded.`,
        },
      }))
      await loadData()
    } catch (err: unknown) {
      setAdjust((prev) => ({
        ...prev,
        [assetCode]: {
          ...prev[assetCode],
          loading: false,
          error: err instanceof Error ? err.message : t("Adjustment failed."),
        },
      }))
    }
  }, [id, loadData, t])

  adjustCapitalRef.current = adjustCapital

  const profit = availableBalance(entries, withdrawals, "USD", 'profit')

  const investorContext = useMemo(() => {
    if (!investor) return ''
    const lines: string[] = []
    lines.push(`Investor: ${investor.full_name || 'Unnamed'} (ID: ${investor.id})`)
    lines.push(`Status: ${investor.is_active ? 'Active' : 'Inactive'}`)
    lines.push(t(`Profit balance (USD): ${show(profit, 'USD')}`))
    lines.push(t("Capital balances:"))
    for (const asset of ASSETS) {
      const bal = availableBalance(entries, withdrawals, asset.code, 'capital')
      lines.push(`- ${asset.name} (${asset.code}): ${show(bal, asset.code)} ${asset.unit}`)
    }
    lines.push(t("Recent ledger entries:"))
    const recent = entries.slice(0, 10)
    if (recent.length === 0) lines.push(t("- none"))
    for (const e of recent) {
      lines.push(`- ${day(e.created_at)} ${e.entry_type} ${e.asset_code} ${e.direction === 'increase' ? '+' : '-'}${show(Number(e.amount), e.asset_code)} ${e.balance_category} ${e.description || ''}`)
    }
    lines.push(t("Recent withdrawal requests:"))
    const recentW = withdrawals.slice(0, 5)
    if (recentW.length === 0) lines.push(t("- none"))
    for (const w of recentW) {
      lines.push(`- ${day(w.created_at)} ${w.withdrawal_type} ${w.amount} ${w.asset_code} ${w.status}`)
    }
    return lines.join('\n')
  }, [investor, entries, withdrawals, profit, t])

  async function sendAIMessage() {
    const userMessage = aiInput.trim()
    if (!userMessage || aiLoading) return
    setAiInput('')
    setAiMessages((prev) => [...prev, { role: 'user', content: userMessage }])
    setAiLoading(true)

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
      if (sessionError || !session) {
        throw new Error(t("Your session has expired. Please sign in again."))
      }
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: userMessage }], investor_context: investorContext }),
      })
      const data: { content?: string; error?: string } = await resp.json()
      if (!resp.ok || !data.content) throw new Error(data.error || t("AI response failed."))
      setAiMessages((prev) => [...prev, { role: 'assistant', content: data.content! }])
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t("Unknown error.")
      setAiMessages((prev) => [...prev, { role: 'assistant', content: t(`Sorry, I couldn't respond: ${message}`) }])
    } finally {
      setAiLoading(false)
    }
  }

  const [statementDate, setStatementDate] = useState('')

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
            [te("Investor"), investor?.full_name || investor?.email || e.investor_id],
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
            [te("Investor"), investor?.full_name || investor?.email || w.investor_id],
            [te("Type"), w.withdrawal_type],
            [te("Asset"), w.asset_code],
            [te("Amount"), `${show(Number(w.amount), w.asset_code)} ${w.asset_code}`],
            [te("Investor note"), w.note || '-'],
            [te("Admin note"), w.admin_note || '-'],
            [te("Payment reference"), w.payment_reference || '-'],
            [te("Paid at"), w.paid_at ? new Date(w.paid_at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : '-'],
          ],
        },
      ],
    })
  }

  function exportStatement() {
    if (!investor) return
    const asOf = statementDate || day(new Date())
    const upTo = entries.filter((e) => day(e.created_at) <= asOf)
    void downloadPdf({
      filename: `dmex-statement-${investor.id.slice(0, 8)}-${asOf}.pdf`,
      title: te("Daily Account Statement"),
      subtitle: `DMEX - ${investor.full_name || investor.email || investor.id} - ${asOf}`,
      meta: [[te("Statement date"), asOf], [te("Investor ID"), investor.id]],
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
            .filter((e) => day(e.created_at) === asOf)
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

  async function toggleActive() {
    if (!investor) return
    const { error: updateError } = await supabase
      .from('profiles')
      .update({ is_active: !investor.is_active })
      .eq('id', investor.id)
    if (updateError) setError(updateError.message)
    else await loadData()
  }

  if (loading) {
    return <FullScreenLoading label={t('Loading investor...')} />
  }

  if (error && !investor) {
    return (
      <div className="p-10">
        <ErrorBanner>{error || t("Investor not found.")}</ErrorBanner>
        <button onClick={() => router.push('/admin/investors')} className="mt-5 text-brand-gold">
          {t("Back to Investors")} </button>
      </div>
    )
  }

  if (!investor) return null

  return (
    <div className="p-6 md:p-10">
      <button onClick={() => router.push('/admin/investors')} className="mb-8 text-brand-gold">
        {t("<- Back to Investors")} </button>

      <h1 className="text-3xl font-bold text-brand-gold">{t("Investor Profile")}</h1>

      {error && (
        <div className="mt-4">
          <ErrorBanner>{error}</ErrorBanner>
        </div>
      )}

      <Card className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold">{investor.full_name || t("Unnamed Investor")}</h2>
            <p className="mt-2 text-sm text-ink-muted">{t("Investor ID:")} {investor.id}</p>
            <p className="mt-1 text-ink-muted">
              {t("Registered:")} {new Date(investor.created_at).toLocaleDateString()}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <ActiveBadge active={investor.is_active} />
            <Button variant="ghost" size="sm" onClick={toggleActive}>
              {investor.is_active ? t('Deactivate') : t('Activate')}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-brand-gold">{t("Available profit")}</h2>
            <p className="mt-2 text-3xl font-bold tabular-nums text-brand-gold">
              {show(profit, "USD")} {"USD"} </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label={t("Statement date")}
              value={statementDate}
              onChange={(e) => e.target.value && setStatementDate(e.target.value)}
              className="rounded-lg border border-hairline-strong bg-brand-navy p-2 text-sm text-ink [color-scheme:dark]"
            />
            <Button variant="secondary" onClick={exportStatement}>
              {t("Daily PDF")}
            </Button>
          </div>
        </div>
      </Card>

      <h2 className="mt-10 text-xl font-semibold text-brand-gold">{t("Capital balances")}</h2>
      <div className="mt-5 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {ASSETS.map((asset) => {
          const st = adjustRef.current[asset.code] || emptyAdjust()
          const balance = show(availableBalance(entries, withdrawals, asset.code, 'capital'), asset.code)
          const held = reservedBalance(withdrawals, asset.code, 'capital')
          return (
            <Card key={asset.code}>
              <p className="text-ink-muted">{asset.name}</p>
              <p className="mt-3 text-2xl font-bold text-brand-gold">{balance}</p>
              <p className="mt-1 text-sm text-ink-faint">
                {asset.unit}{held > 0 ? ` · ${show(held, asset.code)} reserved` : ''}
              </p>
              <button
                onClick={() => {
                  setAdjust((prev) => ({
                    ...prev,
                    [asset.code]: {
                      ...prev[asset.code],
                      open: !st.open,
                      error: '',
                      message: '',
                    },
                  }))
                }}
                className="mt-4 text-xs text-brand-gold underline underline-offset-4 hover:text-ink"
              >
                {st.open ? t("Hide adjustment") : t("Adjust capital")}
              </button>
              {st.open && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void adjustCapitalRef.current?.(asset.code)
                  }}
                  className="mt-4 space-y-3 pt-4 border-t border-hairline"
                >
                  <div className="flex gap-2">
                    <Select
                      value={st.direction}
                      onChange={(e) =>
                        setAdjust((prev) => ({
                          ...prev,
                          [asset.code]: {
                            ...prev[asset.code],
                            direction: e.target.value as 'increase' | 'decrease',
                          },
                        }))
                      }
                    >
                      <option value="increase">{t("Increase")}</option>
                      <option value="decrease">{t("Decrease")}</option>
                    </Select>
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      placeholder={t("Amount")}
                      value={st.amount}
                      onChange={(e) =>
                        setAdjust((prev) => ({
                          ...prev,
                          [asset.code]: { ...prev[asset.code], amount: e.target.value },
                        }))
                      }
                      className="flex-1"
                    />
                  </div>
                  <Textarea
                    placeholder={t("Description (optional)")}
                    value={st.description}
                    onChange={(e) =>
                      setAdjust((prev) => ({
                        ...prev,
                        [asset.code]: { ...prev[asset.code], description: e.target.value },
                      }))
                    }
                    rows={2}
                  />
                  <Button type="submit" loading={st.loading} size="sm">
                    {t("Record adjustment")}
                  </Button>
                  {st.error && <p className="text-xs text-status-danger">{st.error}</p>}
                  {st.message && <p className="text-xs text-status-success">{st.message}</p>}
                </form>
              )}
            </Card>
          )
        })}
      </div>

      <Card className="mt-10">
        <h2 className="text-xl font-semibold text-brand-gold">{t("Recent transactions")}</h2>
        {entries.length === 0 ? (
          <EmptyState>{t("No ledger entries recorded for this investor.")}</EmptyState>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="text-ink-muted">
                <tr>
                  <th className="p-2">{t("Date")}</th>
                  <th className="p-2">{t("Type")}</th>
                  <th className="p-2">{t("Asset")}</th>
                  <th className="p-2">{t("Category")}</th>
                  <th className="p-2">{t("Amount")}</th>
                  <th className="p-2">{t("Note")}</th>
                  <th className="p-2">{t("PDF")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.slice(0, 30).map((e) => (
                  <tr key={e.id} className="border-t border-hairline">
                    <td className="p-2 text-ink-soft">{day(e.created_at)}</td>
                    <td className="p-2 capitalize">{e.entry_type}</td>
                    <td className="p-2">{e.asset_code}</td>
                    <td className="p-2 capitalize">{e.balance_category}</td>
                    <td className={`p-2 tabular-nums ${e.direction === 'increase' ? 'text-status-success' : 'text-status-danger'}`}>
                      {e.direction === 'increase' ? '+' : '-'}
                      {show(Number(e.amount), e.asset_code)}
                    </td>
                    <td className="p-2 text-ink-muted">{e.description || '-'}</td>
                    <td className="p-2">
                      <Button variant="secondary" size="sm" onClick={() => ledgerEntryPdf(e)}>
                        {t("PDF")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="mt-8">
        <h2 className="text-xl font-semibold text-brand-gold">{t("Withdrawal requests")}</h2>
        {withdrawals.length === 0 ? (
          <EmptyState>{t("No withdrawal requests.")}</EmptyState>
        ) : (
          <ul className="mt-4 divide-y divide-hairline">
            {withdrawals.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <span>
                  <span className="block capitalize">{w.withdrawal_type} - {w.status}</span>
                  <span className="text-ink-muted">{day(w.created_at)}</span>
                </span>
                <span className="flex items-center gap-3 tabular-nums">
                  {show(Number(w.amount), w.asset_code)} {w.asset_code}
                  <Button variant="secondary" size="sm" onClick={() => withdrawalPdf(w)}>
                    {t("PDF")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-8">
        <h2 className="text-xl font-semibold text-brand-gold">{t("AI Investment Assistant (Nemotron 3 Ultra)")}</h2>
        <p className="mt-2 text-sm text-ink-muted">
          {t("Ask about your portfolio, balances, or precious metals investing.")} </p>

        <div className="mt-4 max-w-2xl space-y-3">
          {aiMessages.length === 0 ? (
            <p className="text-ink-faint italic">{t("No messages yet. Ask something above!")}</p>
          ) : (
            <div className="space-y-4 max-h-[300px] overflow-y-auto pr-2">
              {aiMessages.map((m, i) => (
                <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                  <div
                    className={`rounded-lg p-3 text-sm max-w-xs ${
                      m.role === 'user'
                        ? 'bg-brand-gold text-brand-navy'
                        : 'bg-brand-surface-hover text-ink'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void sendAIMessage()
          }}
          className="mt-4 flex gap-2"
        >
          <Input
            type="text"
            placeholder={t("Ask about your portfolio...")}
            value={aiInput}
            onChange={(e) => setAiInput(e.target.value)}
            disabled={aiLoading}
            className="flex-1"
          />
          <Button type="submit" loading={aiLoading} disabled={!aiInput.trim()}>
            {t('Send')}
          </Button>
        </form>

        {aiLoading && <p className="mt-2 text-xs text-ink-muted">{t("Nemotron 3 Ultra is thinking...")}</p>}
      </Card>
    </div>
  )
}

export default function InvestorProfilePage() {
  useLanguage()
  const { t } = useLanguage()
  return (
    <Suspense fallback={<SectionLoading label={t('Loading investor profile...')} />}>
      <InvestorProfileContent />
    </Suspense>
  )
}
