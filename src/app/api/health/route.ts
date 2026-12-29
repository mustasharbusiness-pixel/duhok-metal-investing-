import { NextResponse } from 'next/server'
import { getSupabasePublicConfig } from '@/lib/env'

export async function GET() {
  let config: { url: string; anonKey: string }
  try {
    config = getSupabasePublicConfig()
  } catch (err) {
    return NextResponse.json(
      { status: 'error', supabase: 'misconfigured', message: (err as Error).message },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  try {
    const resp = await fetch(`${config.url}/rest/v1/`, {
      headers: { apikey: config.anonKey },
      cache: 'no-store',
    })
    const ok = resp.ok || resp.status === 401 || resp.status === 403
    return NextResponse.json(
      {
        status: ok ? 'ok' : 'degraded',
        supabase: ok ? 'reachable' : `http_${resp.status}`,
        timestamp: new Date().toISOString(),
      },
      { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
    )
  } catch {
    return NextResponse.json(
      { status: 'degraded', supabase: 'unreachable', timestamp: new Date().toISOString() },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
