import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// Best-effort per-instance rate limiting for API POST routes. Serverless instances
// are isolated, so also enable Supabase Auth / Edge rate limiting in production.
type Bucket = { count: number; resetAt: number }
const buckets = new Map<string, Bucket>()

const LIMITS: Record<string, { max: number; windowMs: number }> = {
  '/api/ai/chat': { max: 20, windowMs: 60_000 },
  '/api/admin/invite-investor': { max: 8, windowMs: 60_000 },
  default: { max: 60, windowMs: 60_000 },
}

function clientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  )
}

function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
  }
  const current = buckets.get(key)
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (current.count >= max) return false
  current.count += 1
  return true
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const requestId = crypto.randomUUID()

  if (pathname.startsWith('/api/') && request.method === 'POST') {
    const limit = LIMITS[pathname] ?? LIMITS.default
    if (!allow(`${clientIp(request)}:${pathname}`, limit.max, limit.windowMs)) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again shortly.' },
        {
          status: 429,
          headers: {
            'Retry-After': String(Math.ceil(limit.windowMs / 1000)),
            'Cache-Control': 'no-store',
            'x-request-id': requestId,
          },
        }
      )
    }
  }

  const response = NextResponse.next()
  response.headers.set('x-request-id', requestId)
  if (pathname.startsWith('/api/')) response.headers.set('Cache-Control', 'no-store, max-age=0')
  return response
}

export const config = {
  matcher: ['/api/:path*'],
}
