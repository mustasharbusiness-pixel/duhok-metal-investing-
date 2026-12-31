'use client'

import { useLanguage } from '@/lib/i18n'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAdminSession } from '@/lib/adminSession'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { ErrorBanner, SuccessBanner } from '@/components/ui/Banner'
import { SectionLoading } from '@/components/ui/LoadingState'
import { ActiveBadge } from '@/components/ui/Badge'

type Asset = {
  code: string
  name: string
  unit: string
  short_unit: string
  purpose: string
  decimals: number
  is_active: boolean
  created_at?: string
}

export default function AdminAssetsPage() {
  const { t } = useLanguage()
  const { session } = useAdminSession()
  const [assets, setAssets] = useState<Asset[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState('')
  const [shortUnit, setShortUnit] = useState('')
  const [purpose, setPurpose] = useState('')
  const [decimals, setDecimals] = useState('2')

  const loadAssets = useCallback(async () => {
    const { data, error: queryError } = await supabase
      .from('assets')
      .select('code, name, unit, short_unit, purpose, decimals, is_active, created_at')
      .order('code')

    if (queryError) {
      setError(queryError.message)
    } else {
      setAssets((data as Asset[]) || [])
      setError('')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (session) void Promise.resolve().then(() => loadAssets())
  }, [session, loadAssets])

  async function addAsset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')

    const { error: insertError } = await supabase.from('assets').insert({
      code: code.trim().toUpperCase(),
      name: name.trim(),
      unit: unit.trim(),
      short_unit: shortUnit.trim(),
      purpose: purpose.trim(),
      decimals: Number(decimals),
      is_active: true,
    })

    if (insertError) {
      setError(insertError.message)
    } else {
      setMessage(t("Asset added."))
      setCode('')
      setName('')
      setUnit('')
      setShortUnit('')
      setPurpose('')
      setDecimals('2')
      await loadAssets()
    }
    setBusy(false)
  }

  async function toggleActive(asset: Asset) {
    setBusy(true)
    setError('')
    setMessage('')

    const { error: updateError } = await supabase
      .from('assets')
      .update({ is_active: !asset.is_active })
      .eq('code', asset.code)

    if (updateError) {
      setError(updateError.message)
    } else {
      setMessage(
        `${asset.code} ${asset.is_active ? t('deactivated') : t('activated')}.`,
      )
      await loadAssets()
    }
    setBusy(false)
  }

  return (
    <div className="p-6 md:p-10">
      <h1 className="text-3xl font-bold text-brand-gold">{t("Assets Management")}</h1>
      <p className="mt-2 text-slate-400">{t("Manage registered assets and units.")}</p>

      {error && (
        <div className="mt-5">
          <ErrorBanner>{error}</ErrorBanner>
        </div>
      )}
      {message && (
        <div className="mt-5">
          <SuccessBanner>{message}</SuccessBanner>
        </div>
      )}

      <Card className="mt-8">
        <h2 className="text-xl font-semibold text-brand-gold">{t("Add Asset")}</h2>
        <form onSubmit={addAsset} className="mt-5 grid gap-4 md:grid-cols-3">
          <Input
            className="uppercase"
            placeholder={t("Code (e.g. XAU)")}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Input
            placeholder={t("Name (e.g. Gold)")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            placeholder={t("Unit (e.g. Gram)")}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            required
          />
          <Input
            placeholder={t("Short unit (e.g. g)")}
            value={shortUnit}
            onChange={(e) => setShortUnit(e.target.value)}
            required
          />
          <Input
            placeholder={t("Purpose (optional)")}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          />
          <Input
            type="number"
            min="0"
            max="8"
            placeholder={t("Decimals")}
            value={decimals}
            onChange={(e) => setDecimals(e.target.value)}
            required
          />
          <Button type="submit" loading={busy} className="md:col-span-3">
            {t("Add Asset")}
          </Button>
        </form>
      </Card>

      <div className="mt-8 overflow-x-auto rounded-xl border border-slate-700">
        {loading ? (
          <SectionLoading label={t('Loading assets...')} />
        ) : (
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-brand-surface text-brand-gold">
              <tr>
                <th className="p-4">{t("Code")}</th>
                <th className="p-4">{t("Name")}</th>
                <th className="p-4">{t("Unit")}</th>
                <th className="p-4">{t("Short")}</th>
                <th className="p-4">{t("Decimals")}</th>
                <th className="p-4">{t("Purpose")}</th>
                <th className="p-4">{t("Status")}</th>
                <th className="p-4">{t("Action")}</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((asset) => (
                <tr key={asset.code} className="border-t border-slate-700">
                  <td className="p-4 font-semibold">{asset.code}</td>
                  <td className="p-4">{asset.name}</td>
                  <td className="p-4">{asset.unit}</td>
                  <td className="p-4">{asset.short_unit}</td>
                  <td className="p-4">{asset.decimals}</td>
                  <td className="p-4 text-slate-400">{asset.purpose || '-'}</td>
                  <td className="p-4">
                    <ActiveBadge active={asset.is_active} />
                  </td>
                  <td className="p-4">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => toggleActive(asset)}
                    >
                      {asset.is_active ? t('Deactivate') : t('Activate')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
