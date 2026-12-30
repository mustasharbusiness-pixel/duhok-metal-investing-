import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicConfig } from './env'

const { url, anonKey } = getSupabasePublicConfig()

// Supabase connections can occasionally drop at the transport layer
// ("TypeError: Failed to fetch" / net::ERR_CONNECTION_CLOSED), especially right
// after a write when the UI immediately reloads several tables. Retry only safe
// read requests: never retry POST/PATCH/DELETE, since the server may already
// have committed an operation and a blind retry would duplicate it.
const RETRY_ATTEMPTS = 3
const RETRY_BASE_MS = 300

async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase()
  const retryable = method === 'GET' || method === 'HEAD'
  let lastError: unknown

  for (let attempt = 0; attempt < (retryable ? RETRY_ATTEMPTS : 1); attempt++) {
    try {
      return await fetch(input, init)
    } catch (error) {
      lastError = error
      const isTransientNetworkError =
        error instanceof TypeError ||
        (error instanceof Error &&
          /network|fetch|connection|socket|timeout/i.test(error.message))
      if (!retryable || !isTransientNetworkError || attempt === RETRY_ATTEMPTS - 1) {
        throw error
      }
      await new Promise((resolve) =>
        setTimeout(resolve, RETRY_BASE_MS * (attempt + 1))
      )
    }
  }

  throw lastError
}

export const supabase = createClient(url, anonKey, {
  global: { fetch: resilientFetch },
})
