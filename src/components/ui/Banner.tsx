type Tone = 'danger' | 'success' | 'info' | 'warning'

const toneClasses: Record<Tone, string> = {
  danger: 'border-status-danger/30 bg-status-danger-bg/40 text-status-danger',
  success: 'border-status-success/30 bg-status-success-bg/40 text-status-success',
  info: 'border-status-info/30 bg-status-info-bg/40 text-status-info',
  warning: 'border-status-warning/30 bg-status-warning-bg/40 text-status-warning',
}

export function Banner({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <div className={`rounded-lg border p-4 text-sm ${toneClasses[tone]}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export const ErrorBanner = ({ children }: { children: React.ReactNode }) => (
  <Banner tone="danger">{children}</Banner>
)
export const SuccessBanner = ({ children }: { children: React.ReactNode }) => (
  <Banner tone="success">{children}</Banner>
)
export const InfoBanner = ({ children }: { children: React.ReactNode }) => (
  <Banner tone="info">{children}</Banner>
)
