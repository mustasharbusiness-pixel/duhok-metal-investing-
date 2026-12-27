import { supabase } from '@/lib/supabase'

export type AssetCode = 'XAU' | 'XAG' | 'USD' | 'IQD'

export const ASSETS: { code: AssetCode; name: string; unit: string; digits: number }[] = [
  { code: 'XAU', name: 'Gold', unit: 'g', digits: 2 },
  { code: 'XAG', name: 'Silver', unit: 'kg', digits: 2 },
  { code: 'USD', name: 'US Dollar', unit: 'USD', digits: 2 },
  { code: 'IQD', name: 'Iraqi Dinar', unit: 'IQD', digits: 0 },
]

export const digitsFor = (code: string) => ASSETS.find((a) => a.code === code)?.digits ?? 2

export const show = (value: number, code: string) =>
  Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digitsFor(code),
  })

export const usd = (value: number) =>
  Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })

export const day = (value: string | Date) =>
  new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' })

export const csvCell = (value: unknown) => {
  let text = String(value ?? '')
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n')

export type LedgerEntry = {
  id: string
  investor_id: string
  asset_code: string
  amount: number
  entry_type: string
  direction: 'increase' | 'decrease'
  balance_category: 'capital' | 'profit'
  description: string | null
  reference: string | null
  operation_id: string | null
  created_at: string
}

export type WithdrawalRequest = {
  id: string
  investor_id: string
  withdrawal_type: 'capital' | 'profit'
  asset_code: string
  amount: number
  note: string | null
  status: 'pending' | 'approved' | 'rejected' | 'paid' | 'cancelled'
  admin_note: string | null
  payment_reference: string | null
  created_at: string
  processed_at: string | null
  paid_at: string | null
}

export const recordedBalance = (
  entries: Pick<LedgerEntry, 'asset_code' | 'amount' | 'direction' | 'balance_category'>[],
  code: string,
  category: 'capital' | 'profit',
) =>
  Number(
    entries
      .filter((e) => e.asset_code === code && e.balance_category === category)
      .reduce((sum, e) => sum + (e.direction === 'increase' ? 1 : -1) * Number(e.amount), 0)
      .toFixed(8),
  )

export const reservedBalance = (
  requests: Pick<WithdrawalRequest, 'asset_code' | 'amount' | 'withdrawal_type' | 'status'>[],
  code: string,
  type: 'capital' | 'profit',
) =>
  Number(
    requests
      .filter(
        (r) =>
          r.asset_code === code &&
          r.withdrawal_type === type &&
          (r.status === 'pending' || r.status === 'approved'),
      )
      .reduce((sum, r) => sum + Number(r.amount), 0)
      .toFixed(8),
  )

export const availableBalance = (
  entries: Pick<LedgerEntry, 'asset_code' | 'amount' | 'direction' | 'balance_category'>[],
  requests: Pick<WithdrawalRequest, 'asset_code' | 'amount' | 'withdrawal_type' | 'status'>[],
  code: string,
  category: 'capital' | 'profit',
) => Number((recordedBalance(entries, code, category) - reservedBalance(requests, code, category)).toFixed(8))

export async function loadAllLedgerEntries(investorId: string) {
  const rows: LedgerEntry[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('investor_asset_ledger')
      .select(
        'id, investor_id, asset_code, amount, entry_type, direction, balance_category, description, reference, operation_id, created_at',
      )
      .eq('investor_id', investorId)
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    rows.push(...((data || []) as LedgerEntry[]))
    if ((data || []).length < 1000) break
  }
  return rows
}
