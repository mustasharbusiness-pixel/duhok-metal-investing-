import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig } from '@/lib/env'
import { logError } from '@/lib/logger'

export async function POST(request: Request) {
  try {
    const authorization = request.headers.get('Authorization')
    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const token = authorization.slice('Bearer '.length).trim()

    let supabaseUrl: string
    let anonKey: string
    try {
      ;({ url: supabaseUrl, anonKey } = getSupabasePublicConfig())
    } catch {
      return NextResponse.json(
        { error: 'Server configuration is incomplete.' },
        { status: 500 }
      )
    }
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    if (!serviceKey) {
      return NextResponse.json(
        { error: 'Server configuration is incomplete.' },
        { status: 500 }
      )
    }

    const authClient = createClient(supabaseUrl, anonKey)
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })

    const { data: { user }, error: authError } =
      await authClient.auth.getUser(token)

    if (authError || !user) {
      return NextResponse.json({ error: 'Invalid session.' }, { status: 401 })
    }

    // Check role through the caller's JWT (RLS); service_role intentionally has
    // no table grants on the production project and is used only for Auth Admin.
    // A separate client with the caller's Authorization header is required:
    // auth.getUser(token) alone does not authenticate PostgREST requests.
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: profile, error: profileError } =
      await userClient
        .from('profiles')
        .select('role, is_active')
        .eq('id', user.id)
        .single()

    if (
      profileError ||
      profile?.role !== 'admin' ||
      profile?.is_active !== true
    ) {
      return NextResponse.json(
        { error: 'Admin access required.' },
        { status: 403 }
      )
    }

    let body: { full_name?: unknown; email?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!fullName || fullName.length > 120 || !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: 'Enter a valid name and email address.' },
        { status: 400 }
      )
    }

    const { data, error } = await adminClient.auth.admin.inviteUserByEmail(email, {
      data: {
        full_name: fullName,
      },
      redirectTo: new URL('/auth/confirm', request.url).toString(),
    })

    if (error || !data.user) {
      logError('api.admin.invite-investor', error, { email })
      return NextResponse.json(
        { error: error?.message || 'Could not send invitation.' },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      message: 'Investor invitation sent.',
      user_id: data.user.id,
    })
  } catch (err: unknown) {
    logError('api.admin.invite-investor', err)
    return NextResponse.json(
      { error: 'Unexpected server error.' },
      { status: 500 }
    )
  }
}
