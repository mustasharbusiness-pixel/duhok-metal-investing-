# DMEX — Precious Metals Investment Portfolio

> duhok vault for precious metal investing — Supabase + Next.js application for managing investor capital, physical metal operations, broker hedges, and profit distribution.

## Features

- **Two-step operation workflow** — Step 1 records the operation and all entry details; Step 2 records partial or full closings (up to 20 tranches) with exact P&L, automatic quantity deduction, and immediate pro-rata USD profit posting to investors.
- **Assets** — XAG silver (1 lot = 5,000 oz; kg; USD/kg; lot step 0.01), XAU gold (1 lot = 100 oz; grams; USD/g; lot step 0.001), USD, IQD. Broker prices are always USD/oz.
- **Strategies** — Premium (sell local physical + buy broker long hedge), Discount (buy local physical + sell broker short hedge), Bank hedging (two brokers / global swap), Jewelry manufacture.
- **Admin daily USD rates** — per-day USD/kg XAG, USD/g XAU, USD/IQD, USD/USD; dashboard valuation of all assets and quantities by type.
- **Append-only ledgers** — separate `investor_asset_ledger` (ownership) and `fund_asset_ledger` (custody), plus tamper-proof audit logs enforced by PostgreSQL triggers.
- **Iraqi phone login** — investors sign in with `7504551368` or `+9647504551368` plus password; admins create phone accounts and issue/reset one-time passwords without SMS or SMTP. Investors can change their own password anytime from `/investor`. Email invitations still work.
- **English + Arabic (RTL)** — reactive UI translation with persisted language switcher; PDF exports remain English.
- **PDF-only exports** — entry, tranche, operation, statement, deposit/withdrawal, and audit reports.
- **Hardened security** — RLS on every table, audited `SECURITY DEFINER` RPCs, security headers/CSP, API rate limiting, env validation, health check.

## Stack

Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS, Supabase (Postgres + Auth + PostgREST), jsPDF, NVIDIA Nemotron (optional AI assistant).

## Getting started

1. Copy `.env.example` to `.env.local` and fill in your Supabase URL, anon key, and service-role key.
2. Run `supabase/migrations/001_dmex_schema.sql` once in the Supabase SQL Editor (idempotent; ends with `notify pgrst, 'reload schema';`).
3. `npm install && npm run dev` → http://localhost:3000
4. See `SETUP.md` for the step-by-step SQL Editor instructions and end-to-end smoke test.

## Production deployment

See `PRODUCTION.md` for Vercel deployment, environment variables, Supabase Auth/SMTP/backup checklist, and post-deploy smoke test. `supabase/production/clean_demo_data.sql` removes demo/test data while keeping assets and the admin account.

## Documentation

- `SETUP.md` — installation, SQL migration, and smoke test
- `PRODUCTION.md` — Vercel deployment and production hardening
- `REPORT.md` — full architecture, formulas, RPC list, and project history
- `AI_HANDOFF_PROMPT.md` — reusable prompt for reproducing this app

## Security notes

Never commit `.env.local` or expose `SUPABASE_SERVICE_ROLE_KEY` to the browser. Financial rows are append-only; correcting posted entries requires a documented admin SQL procedure, never direct edits.
