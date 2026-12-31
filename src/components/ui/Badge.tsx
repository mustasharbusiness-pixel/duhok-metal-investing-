'use client'

import { useLanguage } from '@/lib/i18n'

type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral'

const toneClasses: Record<Tone, string> = {
  success: 'bg-status-success-bg text-status-success',
  danger: 'bg-status-danger-bg text-status-danger',
  warning: 'bg-status-warning-bg text-status-warning',
  info: 'bg-status-info-bg text-status-info',
  neutral: 'bg-status-neutral-bg text-status-neutral',
}

// Covers every status string used across deposits, withdrawals and operations.
const statusTone: Record<string, Tone> = {
  pending: 'warning',
  draft: 'neutral',
  planned: 'info',
  active: 'info',
  closing: 'warning',
  approved: 'success',
  paid: 'success',
  closed: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
}

export function Badge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${toneClasses[tone]}`}
    >
      {children}
    </span>
  )
}

/** Renders a status pill for the app's known lifecycle statuses (deposits, withdrawals,
 *  operations). Falls back to a neutral pill for anything unrecognized. */
export function StatusBadge({ status }: { status: string }) {
  const { t } = useLanguage()
  const tone = statusTone[status] ?? 'neutral'
  return <Badge tone={tone}>{t(status)}</Badge>
}

export function ActiveBadge({ active }: { active: boolean }) {
  const { t } = useLanguage()
  return <Badge tone={active ? 'success' : 'neutral'}>{active ? t('Active') : t('Inactive')}</Badge>
}
