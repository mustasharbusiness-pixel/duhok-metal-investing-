'use client'

import { useLanguage } from '@/lib/i18n'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useInvestorSession } from '@/lib/adminSession'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Input'
import { ErrorBanner, SuccessBanner } from '@/components/ui/Banner'
import { SectionLoading, EmptyState } from '@/components/ui/LoadingState'
import { StatusBadge } from '@/components/ui/Badge'

type Deposit = {
  id: string
  asset_code: string
  amount: number
  reference: string
  status: string
  admin_note: string | null
  created_at: string
  processed_at: string | null
}

const ASSETS = [
  { code: 'XAU', name: 'Gold', unit: 'g', digits: 3 },
  { code: 'XAG', name: 'Silver', unit: 'kg', digits: 3 },
  { code: 'USD', name: 'US Dollar', unit: 'USD', digits: 2 },
  { code: 'IQD', name: 'Iraqi Dinar', unit: 'IQD', digits: 0 },
]

const show = (value: number, code: string) =>
  value.toLocaleString('en-US', {
    maximumFractionDigits: ASSETS.find((a) => a.code === code)?.digits ?? 2,
  })

const day = (value: string) =>
  new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' })

export default function InvestorDepositPage() {
  const { t } = useLanguage()
  const { session } = useInvestorSession()
  const [deposits, setDeposits] = useState<Deposit[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const [assetCode, setAssetCode] = useState("USD")
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')

  const loadDeposits = useCallback(async (userId: string) => {
    const { data, error: queryError } = await supabase
      .from('deposit_requests')
      .select('id, asset_code, amount, reference, status, admin_note, created_at, processed_at')
      .eq('investor_id', userId)
      .order('created_at', { ascending: false })

    if (queryError) {
      setError(queryError.message)
    } else {
      setDeposits((data as Deposit[]) || [])
      setError('')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (session) void Promise.resolve().then(() => loadDeposits(session.userId))
  }, [session, loadDeposits])

  async function submitDeposit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')

    const amountValue = Number(amount)
    if (!amountValue || amountValue <= 0) {
      setError(t("Please enter a valid amount greater than 0."))
      setBusy(false)
      return
    }

    if (!session) {
      setError(t("Session expired. Please sign in again."))
      setBusy(false)
      return
    }

    const { error: insertError } = await supabase.from('deposit_requests').insert({
      investor_id: session.userId,
      asset_code: assetCode,
      amount: Number(amount),
      reference: reference.trim(),
    })

    if (insertError) {
      setError(insertError.message)
    } else {
      setMessage(t("Deposit request submitted. It will be reviewed by an administrator."))
      setAmount('')
      setReference('')
      await loadDeposits(session.userId)
    }
    setBusy(false)
  }

  if (loading) {
    return <SectionLoading label={t("Loading your deposits...")} />
  }

  return (
    <div className="mt-8">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-brand-gold">{t("Deposit Funds")}</h1>
        <p className="text-slate-300">
          {t("Submit a deposit request for admin approval.")} </p>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorBanner>{error}</ErrorBanner>
        </div>
      )}
      {message && (
        <div className="mb-4">
          <SuccessBanner>{message}</SuccessBanner>
        </div>
      )}

      <Card className="mb-8">
        <h2 className="mb-4 text-lg font-semibold text-brand-gold">{t("New Deposit Request")}</h2>
        <form onSubmit={submitDeposit} className="grid gap-4 md:grid-cols-3">
          <Select value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
            {ASSETS.map((a) => (
              <option key={a.code} value={a.code}>
                {t(a.name)} ({a.code})
              </option>
            ))}
          </Select>
          <Input
            type="number"
            min="0.000001"
            step="any"
            placeholder={t("Amount")}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
          <Input
            placeholder={t("Reference / transaction ID")}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            required
          />
          <div className="md:col-span-3">
            <Button type="submit" loading={busy}>
              {t("Submit Deposit Request")}
            </Button>
          </div>
        </form>
      </Card>

      <h2 className="text-lg font-semibold">{t("Deposit History")}</h2>
      {deposits.length === 0 ? (
        <EmptyState>{t("No deposit requests yet.")}</EmptyState>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="text-slate-400">
              <tr>
                <th className="p-2">{t("Date")}</th>
                <th className="p-2">{t("Asset")}</th>
                <th className="p-2">{t("Amount")}</th>
                <th className="p-2">{t("Reference")}</th>
                <th className="p-2">{t("Status")}</th>
                <th className="p-2">{t("Admin Note")}</th>
              </tr>
            </thead>
            <tbody>
              {deposits.map((d) => (
                <tr key={d.id} className="border-t border-slate-700">
                  <td className="p-2 text-slate-300">{day(d.created_at)}</td>
                  <td className="p-2">{d.asset_code}</td>
                  <td className="p-2 tabular-nums">{show(Number(d.amount), d.asset_code)}</td>
                  <td className="p-2 text-slate-300">{d.reference}</td>
                  <td className="p-2">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="p-2 text-slate-400">{d.admin_note || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
