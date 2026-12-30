import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig } from '@/lib/env'
import { logError } from '@/lib/logger'
import { authEmailToPhone, generateTemporaryPassword } from '@/lib/iraqiPhone'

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
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: { user }, error: authError } = await authClient.auth.getUser(token)
    if (authError || !user) {
      return NextResponse.json({ error: 'Invalid session.' }, { status: 401 })
    }

    // Caller role is checked through the caller's JWT (RLS).
    const { data: caller, error: callerError } = await userClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single()

    if (callerError || caller?.role !== 'admin' || caller?.is_active !== true) {
      return NextResponse.json(
        { error: 'Admin access required.' },
        { status: 403 }
      )
    }

    let body: { user_id?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const investorId = typeof body.user_id === 'string' ? body.user_id.trim() : ''
    if (!investorId || !/^[0-9a-f-]{36}$/i.test(investorId)) {
      return NextResponse.json({ error: 'Invalid investor ID.' }, { status: 400 })
    }

    const { data: targetProfile, error: targetError } = await userClient
      .from('profiles')
      .select('role, email')
      .eq('id', investorId)
      .single()

    if (targetError || !targetProfile || targetProfile.role !== 'investor') {
      return NextResponse.json({ error: 'Investor not found.' }, { status: 404 })
    }

    const tempPassword = generateTemporaryPassword()
    const { error: updateError } = await adminClient.auth.admin.updateUserById(
      investorId,
      { password: tempPassword }
    )

    if (updateError) {
      logError('api.admin.investor-password', updateError, { investorId })
      return NextResponse.json(
        { error: updateError.message || 'Could not reset password.' },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      phone: authEmailToPhone(targetProfile.email ?? null),
      temp_password: tempPassword,
    })
  } catch (err: unknown) {
    logError('api.admin.investor-password', err)
    return NextResponse.json(
      { error: 'Unexpected server error.' },
      { status: 500 }
    )
  }
}
