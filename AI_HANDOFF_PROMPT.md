# Handoff Prompt — Give This to Another AI to Build Another Version

## How to use it
1. Open a fresh session with the other AI in a **new empty folder** (e.g. `DPMI\dmex-v2`), or in a folder where you want a new app.
2. Paste the entire prompt block below as the first message.
3. If you want it to reproduce this exact codebase rather than design from scratch, also attach or point it to:
   - `DPMI\dmex-fresh\supabase\migrations\001_dmex_schema.sql`
   - `DPMI\dmex-fresh\REPORT.md`
   - `DPMI\dmex-fresh\src\app\admin\operations\page.tsx`
4. Tell it explicitly: **"Do not touch any existing project. Local commits only, never push."**
5. After it writes the SQL, ask it to validate the SQL with `libpg-query` (parseSync + parsePlPgSQLSync for every function) before giving you the file to run in the Supabase SQL Editor.

---

## Copy-paste prompt

```text
You are building a fresh, production-style Supabase + Next.js web app called DMEX (Diamond & Precious Metals Exchange) investment portfolio. Work ONLY in the current empty folder. Do not touch, read for editing, or delete any other project on disk. Local git commits only — NEVER push, never connect GitHub. The user creates and manages the Supabase project in the dashboard and runs SQL manually in the Supabase SQL Editor; do not attempt to apply migrations to the live database yourself.

### Tech stack & structure
- Next.js (App Router, TypeScript, Tailwind CSS), Supabase JS client, jsPDF + jspdf-autotable for PDF generation.
- One single, idempotent, self-contained SQL migration at `supabase/migrations/001_dmex_schema.sql` (all tables, RLS policies, triggers, functions/RPCs, grants, and a final `notify pgrst, 'reload schema';`).
- `.env.example` plus a gitignored `.env.local` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- ESLint + TypeScript strict checks + `next build` must all pass before you report done.

### Core workflow — TWO STEPS ONLY (main requirement)
The admin operations page `/admin/operations` must be a two-step wizard with two prominent buttons at the top: "1 · Record operation & details" and "2 · Partial / full closing", plus a collapsed "Show more tools" toggle for secondary features (bank hedging, jewelry manufacture, extra expenses, draft tools, full transaction PDFs).

STEP 1 — Record operation and all entry details (one atomic form / one RPC):
- Fields: operation name, strategy (Premium / Discount), metal (Silver XAG / Gold XAU), physical quantity, local entry price, broker entry price per oz, broker lot size, optional note.
- Operation number and creation date are generated automatically by the database and displayed on screen and on the PDF.
- On submit: atomically create the operation with status `active` and `started_at = now()`, save entry details as locked JSONB `trade_legs`, capture a snapshot of every active investor's eligible `capital`-category balance in that metal (`operation_balance_snapshots` with `eligible_value_usd = eligible_balance × local entry price`), write audit logs, and return the new id/number/snapshot count.
- Immediately export the ENTRY PDF containing: operation number, name, date, strategy, metal, quantity, local entry price, broker entry price, lot size / hedge ounces, and participating investor names with their snapshotted capital and share %.
- No P&L exists after Step 1. Move the UI straight to Step 2.

STEP 2 — Partial closing OR close entire remaining position:
- Mode toggle: "Partial closing" (enter closed quantity, closed broker lots, local closing price, broker closing price, office/local commission, broker commission, optional note) vs "Close entire remaining position" (only closing prices and commissions; remaining quantity and lots are auto-filled).
- Show live step-by-step P&L calculation preview that exactly matches the closing PDF and the database formula.
- Automatically deduct closed quantity and closed lots from the operation's remaining position; allow up to 20 closing tranches; show remaining quantity cards and closing records table with a PDF button per closing.
- After EVERY partial or full closing, divide that closing's net USD P&L pro rata among the Step-1 start-snapshot investors by `eligible_value_usd` and POST each share immediately to the investor's audited USD profit ledger (`investor_asset_ledger`, `asset_code = 'USD'`, `balance_category = 'profit'`, `entry_type = 'profit_allocation'`). Absorb cent rounding drift in the last investor row. Store per-closing allocations in `operation_closing_allocations`.
- Export a PDF for EVERY closing with: total operation details, step-by-step P&L calculation, commissions/expenses, net result, each investor's share % and USD amount, and cumulative net share.
- "Finish operation" finalizes status `closed` and deducts any extra expenses added after the last closing exactly once (no double posting); `approve_operation_profits` must be idempotent when `profit_posted`.

### Metals, units, lot sizes (critical)
- XAG silver: 1.0 lot = 5,000 oz; physical quantity in **kg**, local price **USD/kg**; broker prices always **USD/oz**; lot minimum/step `0.01` (50 oz).
- XAU gold: 1.0 lot = 100 oz; physical quantity in **grams**, local price **USD/g**; broker prices always **USD/oz**; lot minimum/step `0.001` (0.1 oz).
- Provide SQL functions `public.oz_per_lot(text)` and `public.lot_step(text)`; UI uses `min={lotStep(asset)}` with `step="any"` so that a value like `0.2` is accepted directly; SQL enforces minimum and multiple of step.
- Show equivalent ounces and kg in entry/closing details.

### Strategies & exact P&L formula
- Premium (`local_sale_comex`) = sell local physical + **buy** broker long hedge.
- Discount (`local_purchase_comex`) = buy local physical + **sell** broker short hedge.
- For a closing:
  - `physicalResult = closedQty × localEntry − closedQty × localClose` (Premium; sign reversed for Discount)
  - `hedgeResult = (brokerClose − brokerEntry) × closedLots × ozPerLot × hedgeSign` where `hedgeSign = +1` for Premium (long), `−1` for Discount (short)
  - `gross = physicalResult + hedgeResult`
  - `net = gross − localCommission − brokerCommission − attributedExtraExpenses`
- MUST reproduce this exact worked example:
  - Entry: silver 60 kg @ 1,410 USD/kg, broker entry 41 USD/oz, 0.4 lots (2,000 oz).
  - Partial close: 30 kg, local buy 1,310 USD/kg, broker close 40.70 USD/oz, 0.2 lots.
  - Calculation: `42,300 − 39,300 = 3,000`; `(40.70 − 41) × 0.2 × 5,000 = −300`; gross = `2,700`; net = `2,700 − commissions and fees`.
  - Remaining = 30 kg / 0.2 lots.
  - Investor net P&L share is credited to their USD balance immediately.

### Security, ledger & audit requirements
- RLS enabled on EVERY table. Every RPC is `SECURITY DEFINER` with `set search_path = public`, checks `public.is_admin()` or `public.is_active_investor()`, re-checks affordability under `FOR UPDATE` locks, and has explicit `revoke all ... from public, anon` + `grant execute ... to authenticated, service_role` (service_role-only for the internal posting RPC).
- Two independent append-only ledgers: `investor_asset_ledger` (ownership: capital/profit/deposits/withdrawals) and `fund_asset_ledger` (custody). Deposits/withdrawals must NEVER auto-mutate custody.
- Immutable append-only triggers on financial ledgers, snapshots, closing tranches, allocations, and audit logs. Audit every privileged action.
- Guard against mutation of `profiles.role`/`is_active` by non-admins and enforce valid operation/deposit/withdrawal status transitions.
- Handle real Supabase error messages in the UI — never swallow errors as a generic "Action failed".

### Other pages & exports
- Admin: dashboard, investors (invite, detail, capital adjustment, ledger), deposits (approve/reject), withdrawals (review), assets, custody, audit log, operations.
- Investor: dashboard, deposit request, own withdrawal request/cancel.
- Bank hedging: two brokers (one free swap, one global swap regardless long/short), buy/sell profit, capital used, lots, net profit, PDF per transaction.
- Jewelry manufacture: weight in grams, labor/scrap/transport/commission, net result, PDF per transaction.
- **PDF-only exports everywhere. No CSV, no XLSX, no spreadsheet download anywhere.**

### Deliverables & validation
1. Complete migration `supabase/migrations/001_dmex_schema.sql`, idempotent, safe to re-run in the Supabase SQL Editor, ending with `notify pgrst, 'reload schema';`.
2. Complete Next.js app with the two-step wizard, PDF exports, and all admin/investor pages.
3. `SETUP.md` with step-by-step SQL Editor instructions and an end-to-end smoke test, plus `PRODUCTION.md` with Vercel deployment, env validation, security headers, API rate limiting, health check, error boundaries, and structured logging.
4. Add English + Arabic (RTL) UI translation with localStorage persistence, `<html lang dir>` sync, Arabic font, and English-only PDFs.
5. Validate before reporting done: `tsc --noEmit`, `eslint .`, `next build`, and parse the SQL + every PL/pgSQL function body using `libpg-query` (`parseSync` and `parsePlPgSQLSync`).
6. Commit locally on `main` only; do not push. Report the commit hashes and any assumptions.
```

---

## Tips for giving the prompt effectively

- **Start clean:** use a new folder and a fresh AI session so old context/Firebase code cannot leak in.
- **Attach reference files if exact parity matters:** the SQL migration is the single most valuable file to share; it already encodes all 16 tables, 33 RPCs, RLS, triggers, and exact formulas.
- **Iterate in phases:** ask the AI for (1) SQL migration first → validate with `libpg-query` → (2) UI second → (3) PDFs third → (4) end-to-end test plan. This catches SQL mistakes like operator precedence (`'text' || jsonb ->> 'key' || 'text'` must be `'text' || (jsonb ->> 'key') || 'text'`) early.
- **Always remind it:** no CSV exports, no pushes, no touching other projects, and the user runs SQL manually in the Supabase dashboard.
