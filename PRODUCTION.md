# DMEX — Production Readiness & Vercel Deployment

## 1. Current state (2026-12-29)

- **Live Supabase project:** `qktngbrvuvfczqynzkdc`
- **Schema:** `supabase/migrations/001_dmex_schema.sql` — 16 tables, 33 RPCs, RLS on every table, append-only financial triggers, explicit `SECURITY DEFINER` grants. Already installed live.
- **Demo data:** cleaned from the live project via `supabase/production/clean_demo_data.sql`. Only the 4 registered assets and the active admin (`kurdishlight@hotmail.com`) remain; operation numbering reset to `#1`.
- **Languages:** English + Arabic (RTL), switcher fixed bottom corner, persisted in `localStorage`. PDF exports remain English (jsPDF Helvetica has no Arabic glyphs).
- **Local git:** commits on `main` only, nothing pushed to GitHub.

## 2. Environment variables

Copy `.env.example` to `.env.local` locally and set the same keys in **Vercel → Project Settings → Environment Variables** (Production + Preview):

| Key | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | client + server | Supabase project URL (`https://<ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | client + server | Supabase publishable/anon key (RLS-protected) |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Auth Admin invitations (`/api/admin/invite-investor`). Never prefix with `NEXT_PUBLIC_`. |
| `NVIDIA_API_KEY` | server only | Optional; empty disables AI assistant (`/api/ai/chat`) |
| `NVIDIA_BASE_URL`, `NVIDIA_MODEL` | server only | Optional NVIDIA endpoint/model overrides |

`src/lib/env.ts` fails fast with an actionable message if the public Supabase config is missing or malformed.

## 3. Supabase dashboard checklist

1. **Authentication → URL Configuration**
   - Site URL: `https://<your-vercel-domain>`
   - Redirect URLs: `https://<your-vercel-domain>/auth/confirm`, `https://<your-vercel-domain>/**`, plus `http://localhost:3000/auth/confirm` for local dev.
2. **Authentication → Providers → Email**
   - Enable email/password, confirm email, and invitation flow. Configure SMTP (Supabase's built-in mailer has low production quotas).
3. **Database → Roles**
   - Confirm `service_role` has no privileges on `public.*` tables (used only for Auth Admin). RLS governs all browser traffic.
4. **Database → Backups**
   - Enable daily backups (Point-in-Time Recovery if available on your plan) and store the SQL migration + cleanup script in version control.
5. **API → Rate Limiting / Edge**
   - Enable Supabase-level rate limiting on Auth and REST; the built-in `src/proxy.ts` limiter is per serverless instance (best effort).

## 4. Deploy to Vercel

```bash
npm ci
npm run lint
npx tsc --noEmit
npm run build
```

1. Import the repository into Vercel (Framework preset: **Next.js**, Root Directory: `DPMI/dmex-fresh` if importing from the monorepo).
2. Add the environment variables from section 2.
3. Deploy. Build should report 19 routes including `/api/health`.
4. Set a custom domain and confirm HTTPS (security headers include HSTS and CSP in production).

> `next.config.ts` uses `turbopack.root = path.resolve(process.cwd(), '..')` to match the `DPMI/` workspace root. If deploying from a standalone copy of `dmex-fresh`, remove that `turbopack.root` line so it resolves to the project directory itself.

## 5. Production hardening included

- `next.config.ts`: `poweredByHeader: false`, `reactStrictMode`, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `CORP`), production-only `HSTS` + `Content-Security-Policy`, `no-store` on `/api/*`.
- `src/proxy.ts` (Next.js 16 `proxy` convention): IP+path rate limits on API POSTs, `x-request-id`, `Cache-Control: no-store` on API responses.
- `src/lib/env.ts`: explicit Supabase config validation.
- `src/lib/logger.ts`: structured JSON error/info logging without secrets.
- `src/app/api/health/route.ts`: `GET /api/health` checks Supabase reachability (`200 ok` / `503 degraded`).
- `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/not-found.tsx`: user-facing error boundaries.
- Fixed ambiguous PostgREST embeds in `admin/deposits` and `admin/withdrawals` using explicit `profiles!..._investor_id_fkey(...)` hints.
- API auth: both POST endpoints validate the caller's Supabase JWT and require an active `admin` profile; `NVIDIA_API_KEY` server-side only; request size caps and strict input validation.

## 6. Post-deploy smoke test

1. `GET https://<domain>/api/health` → `{"status":"ok","supabase":"reachable",...}`.
2. Open `/` → sign in with `kurdishlight@hotmail.com`.
3. Confirm `/admin` shows `TOTAL ASSET VALUE · USD` `$0.00` and 4 registered assets with zero quantities.
4. Switch EN / العربية → layout flips `dir="rtl"`, labels translate, switcher persists after reload, PDFs stay English.
5. Open `/admin/deposits` and `/admin/withdrawals` → no PostgREST relationship errors.
6. Set a daily USD price rate for today on `/admin`, verify dashboard valuation, then clear it before onboarding real funds if not needed.
7. Invite one real investor via `/admin/investors` → confirm email → verify investor dashboard loads.
8. Record a small test operation, close it, verify exact P&L and immediate pro-rata USD posting, export PDFs, then clean test data again with `supabase/production/clean_demo_data.sql`.

## 7. Operational notes

- Financial ledgers and audit logs are append-only via database triggers; correcting mistakes requires a documented admin SQL procedure, never direct edits to posted rows.
- Deposits/withdrawals never auto-mutate fund custody; custody movements are recorded explicitly on `/admin/custody`.
- Two-step workflow, investor start-snapshot profit allocation, and cent-drift handling on the last investor row are enforced in SQL RPCs, not only in the UI.
- Keep `.env.local` and service-role keys out of git; `.gitignore` excludes `.env*` while allowing `.env.example`.
