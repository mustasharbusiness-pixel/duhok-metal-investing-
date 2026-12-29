/** Structured JSON logging for server-side diagnostics (no tokens or secrets). */
export function logError(scope: string, error: unknown, extra?: Record<string, unknown>) {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error')
  console.error(
    JSON.stringify({
      level: 'error',
      scope,
      message,
      ...extra,
      timestamp: new Date().toISOString(),
    })
  )
}

export function logInfo(scope: string, message: string, extra?: Record<string, unknown>) {
  console.info(
    JSON.stringify({
      level: 'info',
      scope,
      message,
      ...extra,
      timestamp: new Date().toISOString(),
    })
  )
}
