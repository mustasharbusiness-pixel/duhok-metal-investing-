'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export type SessionInfo = {
  userId: string
  email: string
  fullName: string
  role: 'admin' | 'investor'
  isActive: boolean
}

/** Redirects to '/' unless the current auth user has the required active role. */
export function useRoleGuard(required: 'admin' | 'investor') {
  const router = useRouter()
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function check() {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!active) return
      if (!user) {
        router.replace('/')
        return
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('role, is_active, full_name')
        .eq('id', user.id)
        .maybeSingle()
      if (!active) return

      if (profile?.is_active !== true || profile.role !== required) {
        await supabase.auth.signOut()
        router.replace('/')
        return
      }

      setSession({
        userId: user.id,
        email: user.email || '',
        fullName: profile.full_name || user.email || '',
        role: profile.role,
        isActive: true,
      })
      setLoading(false)
    }

    void check()
    return () => {
      active = false
    }
  }, [router, required])

  return { session, loading }
}
