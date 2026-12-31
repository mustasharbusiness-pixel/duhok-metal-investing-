'use client'

import { usd } from '@/lib/dmex'

export type AllocationSlice = {
  code: string
  label: string
  value: number
  color: string
}

/** Lightweight SVG donut chart for a USD-value breakdown across assets. No chart library
 *  dependency — just arc math on plain <circle> strokes, so it stays in step with the app's
 *  own design tokens and bundle size. */
export function AllocationDonut({
  slices,
  centerLabel,
}: {
  slices: AllocationSlice[]
  centerLabel?: string
}) {
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  const size = 160
  const center = size / 2
  const radius = 62
  const stroke = 24
  const circumference = 2 * Math.PI * radius

  const arcs = slices
    .filter((s) => s.value > 0)
    .reduce<{ code: string; label: string; value: number; color: string; dash: number; offset: number }[]>(
      (acc, s) => {
        const fraction = total > 0 ? s.value / total : 0
        const dash = fraction * circumference
        const offset = acc.length ? acc[acc.length - 1].offset + acc[acc.length - 1].dash : 0
        acc.push({ ...s, dash, offset })
        return acc
      },
      [],
    )

  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke="var(--color-brand-surface-hover)"
            strokeWidth={stroke}
          />
          {arcs.map((arc) => (
            <circle
              key={arc.code}
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={arc.color}
              strokeWidth={stroke}
              strokeDasharray={`${arc.dash} ${circumference - arc.dash}`}
              strokeDashoffset={-arc.offset}
              strokeLinecap="butt"
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <p className="text-[10px] uppercase tracking-wide text-slate-400">{centerLabel ?? 'Total'}</p>
          <p className="text-lg font-bold tabular-nums text-brand-gold">${usd(total)}</p>
        </div>
      </div>

      <ul className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
        {slices.map((s) => {
          const pct = total > 0 ? (Math.max(0, s.value) / total) * 100 : 0
          return (
            <li key={s.code} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate text-slate-300">{s.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-slate-400">
                {pct.toFixed(1)}% · ${usd(s.value)}
              </span>
            </li>
          )
        })}
        {!arcs.length && <li className="text-slate-500">No value to allocate yet.</li>}
      </ul>
    </div>
  )
}
