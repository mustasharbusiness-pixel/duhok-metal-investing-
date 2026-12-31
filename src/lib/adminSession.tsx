'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import type { SessionInfo } from '@/lib/useRoleGuard'

type RoleSessionContextValue = {
  session: SessionInfo | null
  loading: boolean
}

const AdminSessionContext = createContext<RoleSessionContextValue>({ session: null, loading: true })
const InvestorSessionContext = createContext<RoleSessionContextValue>({ session: null, loading: true })

/** Runs the admin/investor role check exactly once per section layout, instead of every page
 *  re-running its own getUser() + profile fetch. Pages read the result via useAdminSession()/
 *  useInvestorSession() instead of calling useRoleGuard themselves. */
function useRoleCheck(required: 'admin' | 'investor'): RoleSessionContextValue {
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

export function AdminSessionProvider({ children }: { children: React.ReactNode }) {
  const value = useRoleCheck('admin')
  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>
}

export function InvestorSessionProvider({ children }: { children: React.ReactNode }) {
  const value = useRoleCheck('investor')
  return <InvestorSessionContext.Provider value={value}>{children}</InvestorSessionContext.Provider>
}

export const useAdminSession = () => useContext(AdminSessionContext)
export const useInvestorSession = () => useContext(InvestorSessionContext)
