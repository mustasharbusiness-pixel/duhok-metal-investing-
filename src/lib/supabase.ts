import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig } from './env'

const { url, anonKey } = getSupabasePublicConfig()

export const supabase = createClient(url, anonKey)
