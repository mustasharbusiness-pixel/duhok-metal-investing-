'use client'

import { HTMLAttributes } from 'react'
import { useLanguage } from '@/lib/i18n'

export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-xl border border-brand-gold-dark/20 bg-brand-surface p-6 ${className}`}
      {...props}
    />
  )
}

export function StatCard({
  label,
  value,
  description,
  onClick,
}: {
  label: string
  value: string | number
  description?: string
  onClick?: () => void
}) {
  const { t } = useLanguage()
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={`rounded-xl border border-brand-gold-dark/20 bg-brand-surface p-6 text-left transition ${
        onClick ? 'hover:-translate-y-1 hover:border-brand-gold hover:bg-brand-surface-hover' : ''
      }`}
    >
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-3 text-4xl font-bold text-brand-gold">{value}</p>
      {description && <p className="mt-3 text-sm text-ink-muted">{description}</p>}
      {onClick && (
        <p className="mt-5 text-xs font-semibold text-brand-gold">{t("OPEN SECTION ->")}</p>
      )}
    </Tag>
  )
}
