'use client'

import { te, useLanguage } from '@/lib/i18n'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { downloadPdf } from '@/lib/pdf'
import { useRoleGuard } from '@/lib/useRoleGuard'

type AuditRow = {
  id: string
  actor_email: string | null
  actor_name: string | null
  action: string
  entity_type: string
  entity_id: string | null
  summary: string | null
  reference: string | null
  created_at: string
}

export default function AdminAuditPage() {
  const { t } = useLanguage()
  const router = useRouter()
  const { session, loading: authLoading } = useRoleGuard('admin')
  const [rows, setRows] = useState<AuditRow[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!authLoading && session) {
      void (async () => {
        const { data, error: e } = await supabase
          .from('audit_logs')
          .select('id,actor_email,actor_name,action,entity_type,entity_id,summary,reference,created_at')
          .order('created_at', { ascending: false })
          .limit(500)
        if (e) setError(e.message)
        else setRows((data as AuditRow[]) || [])
        setLoading(false)
      })()
    }
  }, [authLoading, session])

  function entryPdf(r: AuditRow) {
    void downloadPdf({
      filename: `dmex-audit-${r.id.slice(0, 8)}.pdf`,
      title: te("Audit Log Entry"),
      subtitle: te("DMEX - Immutable action record"),
      meta: [[te("Entry ID"), r.id], ['Timestamp', r.created_at]],
      sections: [
        {
          title: te("Event details"),
          columns: ['Field', 'Value'],
          rows: [
            [te("Actor"), r.actor_name || r.actor_email || '-'],
            [te("Actor email"), r.actor_email || '-'],
            [te("Action"), r.action],
            [te("Entity type"), r.entity_type],
            [te("Entity ID"), r.entity_id || '-'],
            [te("Summary"), r.summary || '-'],
            [te("Reference"), r.reference || '-'],
          ],
        },
      ],
    })
  }

  function exportPdf() {
    void downloadPdf({
      filename: `dmex-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: te("Audit Log"),
      subtitle: `DMEX - ${visible.length} event(s)`,
      sections: [
        {
          columns: [te("Date"), te("Actor"), te("Action"), 'Entity', te("Summary"), te("Reference")],
          rows: visible.map((r) => [
            r.created_at,
            r.actor_name || r.actor_email || '',
            r.action,
            r.entity_type,
            r.summary || '',
            r.reference || '',
          ]),
        },
      ],
    })
  }

  const q = query.trim().toLowerCase()
  const visible = q
    ? rows.filter((r) =>
        [r.action, r.entity_type, r.actor_email, r.actor_name, r.summary, r.reference]
          .some((v) => (v || '').toLowerCase().includes(q)),
      )
    : rows

  if (loading || authLoading) {
    return <main className="min-h-screen bg-[#071426] p-8 text-white">{t("Loading audit logs...")}</main>
  }

  return (
    <main className="min-h-screen bg-[#071426] p-6 text-white md:p-10">
      <button onClick={() => router.push('/admin')} className="mb-8 text-sm text-[#d4b46a]">
        {t("<- Back to Dashboard")} </button>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#d4b46a]">{t("Audit log")}</h1>
          <p className="mt-2 text-slate-400">{t("Append-only record of financial actions (latest 500).")}</p>
        </div>
        <button onClick={exportPdf} className="rounded-lg border border-[#c5a45e]/40 px-4 py-2 text-sm text-[#d4b46a]">
          {t("Export PDF")} </button>
      </div>
      <input
        className="mt-6 w-full max-w-md rounded-lg border border-slate-600 bg-[#10243b] p-3 text-sm text-white"
        placeholder={t("Search by action, actor, summary...")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p className="mt-5 rounded-lg bg-red-950/60 p-3 text-red-300">{error}</p>}
      <div className="mt-6 overflow-x-auto rounded-xl border border-slate-700">
        {visible.length === 0 ? (
          <p className="p-6 text-slate-400">{t("No audit entries found.")}</p>
        ) : (
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-[#10243b] text-[#d4b46a]">
              <tr><th className="p-3">{t("Date")}</th><th className="p-3">{t("Actor")}</th><th className="p-3">{t("Action")}</th><th className="p-3">{t("Summary")}</th><th className="p-3">{t("PDF")}</th></tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-t border-slate-700">
                  <td className="p-3 text-slate-300">{new Date(r.created_at).toLocaleString()}</td>
                  <td className="p-3 text-slate-300">{r.actor_name || r.actor_email || '-'}</td>
                  <td className="p-3">{r.action}</td>
                  <td className="p-3 text-slate-400">{r.summary || '-'}</td>
                  <td className="p-3">
                    <button onClick={() => entryPdf(r)} className="rounded border border-[#c5a45e]/40 px-2 py-1 text-xs text-[#d4b46a]">{t("PDF")}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  )
}
