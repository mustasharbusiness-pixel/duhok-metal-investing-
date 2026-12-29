/** Validates browser-visible Supabase configuration with actionable errors. */
export function getSupabasePublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()

  if (!url || !anonKey) {
    throw new Error(
      'Missing Supabase configuration. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (or Vercel Project Settings).'
    )
  }
  if (!/^https:\/\/[a-z0-9.-]+\.(supabase\.co|supabase\.com)$/i.test(url)) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL must be a valid https:// Supabase project URL.')
  }
  return { url, anonKey }
}
