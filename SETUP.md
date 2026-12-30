# DMEX Fresh — setup guide

A clean Next.js 16 + Supabase implementation of the DMEX workflow, with **one** self-contained, hardened SQL migration for a **brand-new empty Supabase project**.

No Firebase. No legacy text IDs. No `operation_assets`, `fund_control`, `hedge_positions`, or `set_withdrawal_status`.

## 1. Create a brand-new Supabase project

1. In https://supabase.com/dashboard click **New project**.
2. Choose an organization, a **new** name (e.g. `dmex-fresh`), a strong DB password, and a region.
3. Wait until status is **Active**. Confirm the project ref in the dashboard URL: `https://supabase.com/dashboard/project/<REF>/sql`.

## 2. Run the single SQL migration

Open **SQL Editor** for that new project, paste the entire contents of
`supabase/migrations/001_dmex_schema.sql`, and click **Run**.

The migration creates:
- Tables: `profiles`, `assets`, `app_meta`, `invitations`, `operations`, `operation_expenses`, `operation_partial_closings`, `operation_balance_snapshots`, `profit_allocations`, `investor_asset_ledger`, `fund_asset_ledger`, `deposit_requests`, `withdrawal_requests`, `audit_logs`.
- RLS on every table, `is_admin()` / `is_active_investor()` gates, and an `auth.users -> profiles` trigger that always creates **investor** profiles (client metadata can never grant admin).
- Append-only triggers on ledgers, snapshots, expenses, partial closings and audit logs; monotonic status transitions on operations, deposits and withdrawals.
- 20 admin/investor RPCs with explicit `SECURITY DEFINER` checks, row locking, and exact grants (no default `PUBLIC EXECUTE`).
- Seed assets: `XAU` (g), `XAG` (kg), `USD`, `IQD`.

Verify in SQL Editor:

```sql
select to_regclass('public.operation_balance_snapshots') as snapshots,
       count(*) filter (where code in ('XAU','XAG','USD','IQD')) as seeded_assets
from public.assets;
```

Both should be non-null / `4`.

## 3. Create your admin account

1. In **Authentication -> Users -> Add user**, create your admin email + password (or sign up in the app).
2. Promote that user in **SQL Editor**:

```sql
update public.profiles
set role = 'admin', is_active = true, updated_at = now()
where lower(email) = 'admin@yourdomain.com';
```

3. Sign in at the app and you will land on `/admin`.

Investors can be added from `/admin/investors`, or created directly in **Authentication -> Users**; their `profiles` row is created automatically as an active investor.

### Investor login by Iraqi phone number

Two phone formats are accepted (and no others): `7504551368` or `+9647504551368`. Both are normalized to `+9647504551368`.

- On `/admin/investors`, choose **Phone Account** → enter full name and the Iraqi phone → **Create Phone Account**. The admin receives a one-time temporary password to hand to the investor; no SMTP or SMS provider is required. The investor signs in on `/` using either phone format + that password.
- **Email Invitation** keeps the existing email invite flow for investors who have an email address.
- **Reset Password** on the investors table generates a new one-time temporary password for phone (or email) investors.
- Internally, phone accounts map to a deterministic auth email `9647504551368@dmex.phone`; the canonical phone is also stored in `profiles.phone` by the migration (update an existing database by re-running `001_dmex_schema.sql` in SQL Editor — it is idempotent).
- **Change password (self-service):** after signing in, every investor (phone or email) can use **Change password** on `/investor` to set any new password of at least 8 characters by entering their current password — no email or SMS needed.
- Phone accounts cannot use email password-reset links while signed out; the admin **Reset Password** button remains available as a fallback.

## 4. Configure the app

Copy `.env.example` to `.env.local` and fill in the values from **Project Settings -> API** of the new project:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<REF>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon publishable key>
SUPABASE_SERVICE_ROLE_KEY=<service_role key>
NVIDIA_API_KEY=...          # optional, for the AI assistant panel
NVIDIA_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_MODEL=nemotron-3-ultra
```

**Auth -> URL Configuration**: set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/confirm` to Redirect URLs (plus your production domain when deployed).

Run locally:

```powershell
$env:PATH = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
node node_modules/next/dist/bin/next dev
```

(`npm run dev` may be blocked by Device Guard on this machine; invoking `next` directly with `node` works.)

## 5. End-to-end flow to test

1. **Investor deposit**: investor signs in -> `/investor/deposit` -> submits request -> admin `/admin/deposits` approves (credits `investor_asset_ledger` `deposit_credit`, capital).
2. **Operation (two-step wizard at `/admin/operations`)**:
   - **Step 1 — Record operation & details**: one form for operation name, strategy (Premium/Discount), metal, physical quantity (silver in **kg**, gold in **grams**), local entry price (USD/kg or USD/g), broker entry price (USD/oz) and broker lot size. The operation number and date are generated automatically. Saving snapshots active investors' eligible capital, locks the entry details (no P&L yet) and exports the **entry PDF** with operation number, name, date, entry details and investor names, then moves to Step 2.
   - **Step 2 — Partial or full closing**: choose **Partial closing** (enter closed quantity, closed lots, local closing price, broker closing price, office/broker commissions) or **Close entire remaining position** (only closing prices and commissions; remaining quantity/lots are used automatically), up to 20 closings. The live P&L preview and every closing PDF show the full step-by-step calculation; the closed quantity is deducted from the remaining position; net P&L is **divided pro rata among the start-snapshot investors and posted immediately to their audited USD profit ledger**. **Finish operation** finalizes the operation and captures any expenses added after the last closing (no double posting).
   - **More tools** (toggle) contains bank hedging (two brokers, global swap), jewelry manufacture, extra expenses, draft creation, legacy entry editing and full transaction PDFs.
   - **Premium** (sell local physical + buy broker long hedge) example: 60 kg silver sold locally at 1410 USD/kg, broker entry 41 USD/oz, 0.4 lots. Partial close of 30 kg at 1310 USD/kg local buy and 40.70 USD/oz broker sell with 0.2 lots: physical `30 x (1410 - 1310) = 3000 USD`; hedge `(40.70 - 41) x 0.2 x 5000 oz = -300 USD`; gross `2700 USD`; net `2700 - commissions - extra expenses`.
   - **Discount**: buy local physical + sell broker short hedge; hedge = `(brokerEntry - brokerClose) x closedLots x ozPerLot`.
   - Units by metal: **XAG silver** physical in **kg** / local price **USD/kg**; **XAU gold** physical in **grams** / local price **USD/g**; both hedge prices in **USD/oz**.
   - Lot sizing by metal (`public.oz_per_lot` / `public.lot_step`): **XAG silver** `1.0 lot = 5,000 oz`, minimum/increment `0.01` (`= 50 oz`); **XAU gold** `1.0 lot = 100 oz`, minimum/increment `0.001` (`= 0.1 oz`). Values like `0.2` are accepted directly (no extra decimals needed).
   - **Bank hedging**: free-swap broker + swap broker (global swap applied regardless of long/short); net profit = buy/sell profit + swap - commissions; capital used and lots are recorded; every bank hedging tranche also exports a PDF.
3. **PDF documents**: every transaction row (ledger entry, deposit, withdrawal, custody movement, audit event, operation, partial/full closing) has a **PDF** button, each closing auto-exports its PDF when recorded, and each list has a PDF report export. All CSV export has been removed.
4. **Withdrawal**: investor `/investor` submits profit (USD) or capital (asset) withdrawal -> amount is reserved -> admin `/admin/withdrawals` approves -> **Confirm payment** with mandatory payment reference + checkbox -> investor ledger debited exactly once.
5. **Custody & reconciliation**: admin `/admin/custody` records physical/bank custody independently and compares to investor ownership per asset. Approving deposits/withdrawals never auto-edits custody.
6. **Audit**: `/admin/audit` shows the immutable log, filterable and exportable as PDF.

## Security guarantees

- Self-service `role` / `is_active` / `email` edits are blocked by both RLS and a `BEFORE UPDATE` trigger; only SQL or `service_role` promotes admins.
- All 22 RPCs check `public.is_admin()` or `public.is_active_investor()`, re-verify affordability under `FOR UPDATE` row locks, and enforce status transitions.
- Profit posting is idempotent: each closing's `operation_closing_allocations` row is append-only and linked 1:1 to its `investor_asset_ledger` USD profit entry; `close_operation` only posts any expense delta and writes posted summary rows, so no share is ever credited twice.
- Withdrawals reserve pending/approved amounts; ledger debit happens only on `pay` with a payment reference.
- `/api/admin/invite-investor` and `/api/ai/chat` authenticate the caller's JWT and verify active admin status before acting.
