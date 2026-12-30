// Iraqi mobile numbers: 10 digits starting with 7.
// Accepted formats are strictly: 7504551368 or +9647504551368.
const LOCAL_PHONE = /^7[0-9]{9}$/
const INTL_PHONE = /^\+9647[0-9]{9}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const PHONE_EMAIL_DOMAIN = '@dmex.phone'

/** Returns the canonical E.164 Iraqi phone (+9647XXXXXXXX) or null. */
export function normalizeIraqiPhone(value: string): string | null {
  const s = value.trim()
  if (LOCAL_PHONE.test(s)) return `+964${s}`
  if (INTL_PHONE.test(s)) return s
  return null
}

export function isEmailAddress(value: string): boolean {
  return EMAIL.test(value.trim())
}

export function isPhoneAuthEmail(email: string): boolean {
  return email.toLowerCase().endsWith(PHONE_EMAIL_DOMAIN)
}

/**
 * Supabase Auth signs in with email/password, so phone-only accounts use a
 * deterministic internal email derived from the canonical Iraqi phone number.
 */
export function phoneToAuthEmail(phone: string): string {
  return `${phone.replace(/^\+/, '')}${PHONE_EMAIL_DOMAIN}`
}

/** Recovers the display phone number from a deterministic phone auth email. */
export function authEmailToPhone(email: string | null): string | null {
  if (!email || !isPhoneAuthEmail(email)) return null
  const digits = email.slice(0, -PHONE_EMAIL_DOMAIN.length)
  return `+${digits}`
}

/** Resolves either an email or one of the two accepted Iraqi phone formats. */
export function resolveLoginIdentifier(value: string):
  | { email: string; phone: string | null }
  | null {
  const s = value.trim()
  if (isEmailAddress(s)) return { email: s.toLowerCase(), phone: null }
  const phone = normalizeIraqiPhone(s)
  if (phone) return { email: phoneToAuthEmail(phone), phone }
  return null
}

/** Generates a one-time password for admin-created phone accounts. */
export function generateTemporaryPassword(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}
