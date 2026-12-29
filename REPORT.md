# DMEX Fresh — Full Project Report

_DATE: 2026-12-29_  
_LOCATION: `C:\Users\kurdi\Documents\Default Project\DPMI\dmex-fresh`  
_GIT: local `main` only, **nothing pushed**, no GitHub integration_

---

## 1. Objective & Constraints

Build a fresh **Supabase + Next.js** DMEX (Diamond & Precious Metals Exchange) investment portfolio app with:

- **One self-contained, idempotent, hardened SQL migration** that the user runs manually in the Supabase SQL Editor.
- **PDF-only exports** (no CSV, no XLSX anywhere).
- A **two-step operator workflow**:
  - **Step 1 — Record the operation and all entry details** (one form; generated operation number/date; investor capital snapshot; entry PDF).
  - **Step 2 — Partial or full closing with all closing details and exact P&L**, automatic quantity deduction, immediate pro-rata investor USD P&L posting, and a PDF for every closing.
- **Keep Supabase, drop Firebase.**
- Leave existing projects untouched: `C:\Users\kurdi\Documents\Default Project\fiberbase-dmiv` and `DPMI\dmex-app`.
- User creates/manages the Supabase project in the dashboard and executes SQL manually; no CI/deploy/push.

---

## 2. Live Environment

| Item | Value |
|---|---|
| Supabase project | `qktngbrvuvfczqynzkdc` (`https://qktngbrvuvfczqynzkdc.supabase.co`) |
| Legacy project (parked, unused) | `zkewukpfgcwlzaaqlkzu` |
| Admin login | `kurdishlight@hotmail.com`, profile `34537503-d21a-4f83-9686-a99a4a1a4b5e`, `role = admin`, `is_active = true` |
| Dev server | `next dev` on `http://localhost:3000` (HTTP 200 on `/admin/operations`) |
| Secrets | `.env.local` (gitignored; `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, empty `NVIDIA_API_KEY`) |
| Updated SQL on clipboard | 99,127 chars, 2,503 lines, starts with `-- ====`, ends with `notify pgrst, 'reload schema';` |

The live database has the **final migration installed** (including the fixed `create_and_record_operation` and `post_operation_closing_allocations`).

---

## 3. Tech Stack & File Map

Next.js 16.5.3 (App Router, Turbopack, TypeScript), Supabase JS, jsPDF + jspdf-autotable, Tailwind CSS, ESLint.

```
supabase/migrations/001_dmex_schema.sql   # single idempotent migration (16 tables, 33 RPCs, RLS, triggers, grants)
supabase/production/clean_demo_data.sql   # removes demo/test data, keeps assets + admin
src/lib/i18n.tsx                          # EN/AR reactive translation store + switcher
src/lib/arabic.json                       # 696 Arabic UI strings
src/lib/env.ts                            # public Supabase config validation
src/lib/logger.ts                         # structured JSON server logging
src/proxy.ts                              # API rate limiting + request ID (Next.js 16 proxy)
PRODUCTION.md                             # Vercel deployment + production checklist
src/lib/dmex.ts                           # shared types, day(), usd()
src/lib/supabase.ts                       # browser Supabase client
src/lib/useRoleGuard.ts                   # admin / investor route guard
src/lib/pdf.ts                            # shared jsPDF/autotable renderer
src/app/page.tsx                          # landing / auth entry
src/app/auth/confirm/page.tsx             # email confirmation
src/app/admin/page.tsx                    # admin dashboard
src/app/admin/operations/page.tsx         # main two-step wizard + "Show more tools"
src/app/admin/investors/page.tsx          # investor list / invite
src/app/admin/investors/[id]/page.tsx     # investor detail, capital adjustments, ledger
src/app/admin/deposits/page.tsx           # deposit approval
src/app/admin/withdrawals/page.tsx        # withdrawal review
src/app/admin/assets/page.tsx             # asset management
src/app/admin/custody/page.tsx            # fund custody ledger
src/app/admin/audit/page.tsx              # audit log viewer
src/app/investor/page.tsx                 # investor dashboard
src/app/investor/deposit/page.tsx         # investor deposit request
src/app/api/admin/invite-investor/route.ts
src/app/api/ai/chat/route.ts              # optional AI assistant (needs NVIDIA_API_KEY)
SETUP.md                                  # setup + smoke-test guide
REPORT.md                                 # this report
AI_HANDOFF_PROMPT.md                      # copy-paste prompt for another AI
```

All **18 routes** build cleanly.

---

## 4. Database Design

### 4.1 Tables (15, all with RLS enabled)

| Table | Purpose |
|---|---|
| `profiles` | `id` = auth user id, `email`, `full_name`, `role` (`admin`/`investor`), `is_active` |
| `assets` | `XAU`, `XAG`, `USD`, `IQD`, active flag |
| `app_meta` | generated operation number sequence, metadata |
| `invitations` | investor invitations |
| `operations` | operation number/title, type, asset, quantity, valuation price/basis, status (`draft`/`active`/`closing`/`closed`), `trade_legs`, bank/jewelry details, `total_eligible_balance` |
| `operation_expenses` | extra expenses attached to an operation |
| `operation_partial_closings` | append-only closing tranches (up to 20), exact calculation in `details` JSONB |
| `operation_balance_snapshots` | append-only capital snapshot captured at operation start |
| `profit_allocations` | posted written summary allocations (idempotent with per-closing rows) |
| `operation_closing_allocations` | append-only per-closing investor share records |
| `investor_asset_ledger` | **ownership ledger** (capital, profit, deposits, withdrawals) |
| `fund_asset_ledger` | **custody ledger** (physical/fund holdings; deposits/withdrawals never auto-mutate it) |
| `deposit_requests` | investor deposit requests + approval |
| `withdrawal_requests` | investor withdrawal requests + review |
| `audit_logs` | immutable audit trail |

### 4.2 Security & Integrity

- RLS on every table; `public.is_admin()` / `public.is_active_investor()` checked inside all 32 `SECURITY DEFINER` RPCs with pinned `search_path = public` and explicit `revoke`/`grant`.
- Immutable append-only triggers on ledgers, snapshots, closings, allocations, and audit logs.
- Status-transition guards for operations, deposits, withdrawals.
- Affordability re-verified under `FOR UPDATE` row locks.
- `handle_new_auth_user` auto-creates `profiles` on signup; `guard_profile_privileged_fields` prevents self-escalation.
- `notify pgrst, 'reload schema';` at the end of the migration refreshes PostgREST's schema cache.

### 4.3 RPCs (33)

`is_admin`, `is_active_investor`, `oz_per_lot`, `lot_step`, `handle_new_auth_user`, `guard_profile_privileged_fields`, `set_updated_at`, `prevent_financial_row_mutation`, `guard_allocation_update`, `guard_operation_status`, `guard_deposit_status`, `guard_withdrawal_status`, `write_audit_log`, `post_operation_closing_allocations`, `submit_withdrawal_request`, `review_withdrawal_request`, `approve_deposit_request`, `reject_deposit_request`, `record_investor_deposit`, `adjust_investor_capital`, `record_fund_receipt`, `record_fund_payment`, **`create_and_record_operation`**, `start_operation`, `close_operation`, `approve_operation_profits`, `cancel_own_withdrawal_request`, `add_operation_expense`, `save_operation_trade_legs`, `save_operation_jewelry_details`, `save_operation_bank_hedging_details`, **`record_operation_partial_closing`**, **`save_daily_price_rates`**.

---

## 5. Business Rules & Exact P&L

### 5.1 Metal Units & Lot Sizes

| Metal | Physical unit | Local price | Broker price | 1.0 lot | Lot min / step |
|---|---|---|---|---|---|
| `XAG` silver | **kg** | USD/kg | USD/oz | **5,000 oz** | `0.01` (= 50 oz) |
| `XAU` gold | **grams** | USD/g | USD/oz | **100 oz** | `0.001` (= 0.1 oz) |

UI uses `min={lotStep(asset)}` + `step="any"` so `0.2` is accepted directly; SQL enforces minimum and multiple.

### 5.2 Strategies

- **Premium** (`local_sale_comex`): sell local physical + **buy** broker long hedge.
- **Discount** (`local_purchase_comex`): buy local physical + **sell** broker short hedge.

Broker hedge result for a closing:

```
hedgeResult = (brokerClose - brokerEntry) × closedLots × ozPerLot × hedgeSign
```
where `hedgeSign = +1` for Premium (long hedge), `−1` for Discount (short hedge).

Physical result for a closing (Premium):

```
physicalResult = closedQty × localEntry − closedQty × localClose
```

Net:

```
gross = physicalResult + hedgeResult
net   = gross − localCommission − brokerCommission − extraExpenses(attributed)
```

### 5.3 Worked Example (verified live)

- Entry: silver **60 kg** @ **1,410 USD/kg**, broker entry **41 USD/oz**, **0.4 lots** (2,000 oz).
- Partial closing #1: **30 kg**, local buy **1,310 USD/kg**, broker close **40.70 USD/oz**, **0.2 lots**:
  - `42,300 − 39,300 = 3,000`
  - `(40.70 − 41) × 0.2 × 5,000 = −300`
  - Gross = net = **2,700 USD** (before commissions/expenses)
  - Remaining: **30 kg / 0.2 lots**
- Second closing closes the entire remaining 30 kg; total closed = 60 / 60 kg.
- Investor with 100 kg XAG start-snapshot capital (100% share) was credited **+2,700.00 USD** in `investor_asset_ledger` (`entry_type = profit_allocation`, `balance_category = profit`) at closing #1, before finalization.

### 5.4 Capital Snapshot & P&L Posting

- At Step 1 (`create_and_record_operation`), active investors' `capital`-category balances in the operation asset are snapshotted (`operation_balance_snapshots`), with `eligible_value_usd = eligible_balance × localEntryPrice`, and `total_eligible_balance` is stored.
- After **every** partial or full closing, `post_operation_closing_allocations` divides that closing's net USD pro rata by `eligible_value_usd` and posts each share immediately to the investor's USD profit ledger; cent drift is absorbed by the last row.
- Extra expenses added after the last closing are deducted once by `close_operation`; `approve_operation_profits` is idempotent when `profit_posted`.
- Up to **20 closing tranches**; remaining quantity/lots are auto-deducted.

### 5.5 Bank Hedging & Other Tools

Two brokers (one free swap, one global swap regardless long/short), buy/sell profit, capital used, lots, net profit, PDF per transaction. Also jewelry manufacture details and extra expenses. **PDF-only everywhere.**

---

## 6. UI — Two-Step Wizard (`/admin/operations`)

Top buttons: **1 · Record operation & details**, **2 · Partial / full closing**, **Show more tools**.

**Step 1** — Single form: operation name, Premium/Discount, Silver/Gold, quantity (kg or g), local entry price, broker entry price (USD/oz), broker lot size, notes. Operation number and date are auto-generated. On save (`create_and_record_operation`): creates `active` operation, snapshots investors, locks entry details, exports **entry PDF** (number, name, date, entry details, investor names), and advances to Step 2.

**Step 2** — Two modes:
- **Partial closing**: closed quantity, closed lots, local closing price, broker closing price, office/broker commissions, optional note.
- **Close entire remaining position**: only closing prices and commissions; remaining quantity/lots auto-filled.

Live P&L breakdown preview mirrors the PDF calculation line by line; after every closing the closed quantity is deducted, investor shares are posted immediately, and a closing PDF is exported (total operation details, step-by-step P&L, per-investor shares, cumulative net share). **Finish operation** finalizes and captures late expenses without double posting.

**Show more tools** — bank hedging, jewelry, extra expenses, legacy draft creation/entry editing, full transaction PDFs, and "Continue with an existing operation".

---

## 7. Setup & Validation

1. Create a fresh Supabase project; copy Project URL, anon key, service_role key into `.env.local`.
2. Paste `supabase/migrations/001_dmex_schema.sql` into Supabase SQL Editor → **Run** (idempotent; ends with `notify pgrst, 'reload schema';`).
3. `npm install` → `npm run dev`.
4. Add investor(s) and approve XAG/XAU capital deposit **before** Step 1 (start snapshot uses existing capital).
5. Run Step 1 → Step 2 partial/full closing → Finish operation.

Validation completed on `b5d0e19`:
- `tsc --noEmit` — pass
- `eslint .` — pass
- `next build` — pass (18 routes)
- `libpg-query` `parseSync` + 32 `parsePlPgSQLSync` — pass
- Live end-to-end UI test of the exact 60 kg / 30 kg example — pass (entry PDF, partial PDF, full PDF, +2,700 USD ledger credit, closed status)

---

## 8. Current Live Data & Notes

- **Demo data cleaned** on 2026-12-29 with `supabase/production/clean_demo_data.sql`: only 4 assets and the active admin (`kurdishlight@hotmail.com`) remain; operation numbering reset to `#1`; all append-only triggers verified enabled.
- `NVIDIA_API_KEY` is empty, so `/api/ai/chat` reports the key is missing (optional feature).
- Earlier UI bug: errors were swallowed as `"Action failed"`; fixed in `5c4eb94` to display real Supabase errors.
- Earlier SQL bug: `'Local entry price (' || v_details ->> 'priceUnit' || ')'` caused `invalid input syntax for type json`; fixed with parentheses in `b5d0e19` and applied to the live DB.
- No CSV exports exist; all reports are PDF.

---

## 9. Daily USD Price Rates & Dashboard Valuation

- `public.daily_price_rates` (`rate_date`, `asset_code`, `price_usd`) + `save_daily_price_rates(date, jsonb)`.
- Dashboard top card shows **total value of all assets in USD** and per-type total quantities. It resolves the exact date's rate, else the most recent earlier rate (showing its source date), else USD = 1 and other assets = 0.
- Totals come from signed `investor_asset_ledger` amounts (capital + profit).

---

## 10. English / Arabic (RTL)

- `src/lib/i18n.tsx` + `src/lib/arabic.json` (696 entries) provide reactive EN/AR translations via `useLanguage()`/`t()`, persisted in `localStorage`, with `<html lang dir>` synced before hydration.
- `src/app/rtl.css` mirrors directional utilities; `Cairo` font loaded via `next/font/google` for Arabic.
- PDF exports stay English (`te()` wrapper) because jsPDF's built-in font cannot render Arabic glyphs.

---

## 11. Production Hardening (Vercel target)

See `PRODUCTION.md` for the full checklist. Implemented: security headers + CSP/HSTS, `src/proxy.ts` API rate limiting, env validation, structured logging, `/api/health`, error/not-found boundaries, API request size caps, fixed ambiguous PostgREST `profiles` embeds in deposits/withdrawals, `.env.example`, and demo data cleanup.
