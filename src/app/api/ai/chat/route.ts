import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig } from '@/lib/env'
import { logError } from '@/lib/logger'

const NVIDIA_BASE_URL = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1'
const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'nemotron-3-ultra'
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY

type ChatMessage = { role: 'user' | 'assistant'; content: string }

const MAX_MESSAGES = 20
const MAX_CONTENT_CHARS = 4000
const MAX_CONTEXT_CHARS = 12000

export async function POST(req: Request) {
  // This assistant receives investor ledger context, so require an active admin.
  const authorization = req.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let supabaseUrl: string
  let anonKey: string
  try {
    ;({ url: supabaseUrl, anonKey } = getSupabasePublicConfig())
  } catch {
    return NextResponse.json({ error: 'Server configuration is incomplete.' }, { status: 500 })
  }

  const authClient = createClient(supabaseUrl, anonKey)
  const { data: { user }, error: authError } = await authClient.auth.getUser(
    authorization.slice('Bearer '.length).trim()
  )
  if (authError || !user) {
    return NextResponse.json({ error: 'Invalid session.' }, { status: 401 })
  }

  // auth.getUser(token) validates the JWT but does not set the Authorization
  // header on PostgREST reads, so use a client bound to the caller's token.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: profile } = await userClient
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin' || profile?.is_active !== true) {
    return NextResponse.json({ error: 'Admin access required.' }, { status: 403 })
  }

  if (!NVIDIA_API_KEY) {
    return NextResponse.json(
      { error: 'NVIDIA_API_KEY is not configured on the server.' },
      { status: 500 }
    )
  }

  const contentLength = Number(req.headers.get('content-length') || '0')
  if (contentLength > 64_000) {
    return NextResponse.json({ error: 'Request body too large.' }, { status: 413 })
  }

  let body: { messages?: unknown; investor_context?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const { messages, investor_context } = body
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return NextResponse.json({ error: 'messages must be a non-empty array (max 20).' }, { status: 400 })
  }

  const validated: ChatMessage[] = []
  for (const item of messages) {
    if (
      !item ||
      typeof item !== 'object' ||
      !('role' in item) ||
      !('content' in item) ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      typeof item.content !== 'string' ||
      item.content.trim().length === 0 ||
      item.content.length > MAX_CONTENT_CHARS
    ) {
      return NextResponse.json({ error: 'Invalid message format.' }, { status: 400 })
    }
    validated.push({ role: item.role, content: item.content })
  }

  const context = typeof investor_context === 'string'
    ? investor_context.slice(0, MAX_CONTEXT_CHARS)
    : ''

  const systemPrompt = context
    ? `You are a helpful investment assistant for DMEX Precious Metals Investing. The investor's current portfolio context is below. Answer questions about their balances, transactions, and precious metals investing. Be concise and professional. Do not give financial advice beyond general education.

Investor context:
${context}`
    : 'You are a helpful investment assistant for DMEX Precious Metals Investing. Answer questions about precious metals investing and portfolio management. Be concise and professional. Do not give personalized financial advice.'

  const payload = {
    model: NVIDIA_MODEL,
    messages: [{ role: 'system', content: systemPrompt }, ...validated],
    temperature: 0.5,
    top_p: 0.9,
    max_tokens: 1024,
    stream: false,
  }

  try {
    const resp = await fetch(`${NVIDIA_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${NVIDIA_API_KEY}`,
      },
      body: JSON.stringify(payload),
    })

    if (!resp.ok) {
      return NextResponse.json(
        { error: `NVIDIA API error (${resp.status}).` },
        { status: 502 }
      )
    }

    const data: unknown = await resp.json()
    const content =
      typeof data === 'object' && data !== null && 'choices' in data &&
      Array.isArray(data.choices)
        ? (data.choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content
        : undefined

    if (typeof content !== 'string' || !content) {
      return NextResponse.json({ error: 'No response from AI model.' }, { status: 502 })
    }

    return NextResponse.json({ content })
  } catch (err: unknown) {
    logError('api.ai.chat', err)
    return NextResponse.json(
      { error: 'Failed to reach NVIDIA API.' },
      { status: 502 }
    )
  }
}
