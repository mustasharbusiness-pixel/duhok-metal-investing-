-- ============================================================================
-- DMEX — Fresh Supabase schema (complete, hardened, single migration)
-- Run ONCE in the SQL Editor of a brand-new empty Supabase project.
--
-- Security model:
--   * RLS is enabled on every table; public.is_admin() is the only admin gate.
--   * New auth users get an 'investor' profile via trigger; admin promotion is
--     SQL/service-role only (client metadata can never grant admin).
--   * All financial mutations happen through audited, atomic SECURITY DEFINER
--     RPCs with explicit role checks, state checks and row locking.
--   * Financial history (ledgers, snapshots, expenses, partial closings,
--     audit logs) is append-only via triggers.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Core tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  phone text unique,
  full_name text not null default '',
  role text not null default 'investor' check (role in ('admin', 'investor')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Safe to re-run on databases created before phone login was added.
alter table public.profiles add column if not exists phone text unique;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_phone_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_phone_check
      check (phone is null or phone ~ '^\+9647[0-9]{9}$');
  end if;
end $$;

create table if not exists public.assets (
  code text primary key,
  name text not null,
  unit text not null,
  short_unit text not null,
  purpose text not null default '',
  decimals integer not null default 2 check (decimals >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.assets (code, name, unit, short_unit, purpose, decimals) values
  ('XAU', 'Gold', 'Gram', 'g', 'Investor physical gold capital', 2),
  ('XAG', 'Silver', 'Kilogram', 'kg', 'Investor physical silver capital', 2),
  ('USD', 'US Dollar', 'USD', 'USD', 'Cash capital and profit distribution', 2),
  ('IQD', 'Iraqi Dinar', 'IQD', 'IQD', 'Local cash capital', 0)
on conflict (code) do nothing;

-- Daily USD price rate per asset unit (USD/kg for XAG, USD/g for XAU, USD/USD = 1,
-- USD/IQD for IQD). Used to value total assets on the admin dashboard for any date.
create table if not exists public.daily_price_rates (
  rate_date date not null,
  asset_code text not null references public.assets(code),
  price_usd numeric not null check (price_usd > 0),
  note text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (rate_date, asset_code)
);

create table if not exists public.app_meta (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  invited_by uuid references public.profiles(id),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.operations (
  id uuid primary key default gen_random_uuid(),
  operation_number integer generated always as identity,
  title text not null,
  operation_type text not null check (
    operation_type in ('local_sale_comex', 'local_purchase_comex', 'jewelry_manufacture', 'bank_hedging')
  ),
  description text,
  asset_code text not null references public.assets(code),
  quantity_used numeric not null check (quantity_used > 0),
  valuation_price_usd numeric not null check (valuation_price_usd > 0),
  valuation_basis text,
  status text not null default 'draft' check (status in ('draft', 'planned', 'active', 'closing', 'closed')),
  total_expenses_usd numeric not null default 0 check (total_expenses_usd >= 0),
  total_eligible_balance numeric not null default 0 check (total_eligible_balance >= 0),
  gross_result_usd numeric,
  net_result_usd numeric,
  profit_posted boolean not null default false,
  settlement_notes text,
  trade_legs jsonb,
  jewelry_details jsonb,
  bank_hedging_details jsonb,
  created_by uuid references public.profiles(id),
  started_at timestamptz,
  closed_at timestamptz,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Idempotent upgrade for databases created before bank_hedging_details existed.
alter table public.operations add column if not exists bank_hedging_details jsonb;

create table if not exists public.operation_expenses (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  description text not null,
  asset_code text not null references public.assets(code),
  amount numeric not null check (amount > 0),
  usd_valuation numeric not null check (usd_valuation >= 0),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.operation_partial_closings (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  tranche_number integer not null check (tranche_number > 0),
  net_after_commissions_usd numeric not null,
  note text,
  details jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (operation_id, tranche_number)
);

create table if not exists public.operation_balance_snapshots (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  investor_id uuid not null references public.profiles(id) on delete cascade,
  asset_code text not null references public.assets(code),
  eligible_balance numeric not null check (eligible_balance >= 0),
  valuation_price_usd numeric not null check (valuation_price_usd > 0),
  eligible_value_usd numeric not null check (eligible_value_usd >= 0),
  captured_at timestamptz not null default now(),
  unique (operation_id, investor_id, asset_code)
);

create table if not exists public.profit_allocations (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  investor_id uuid not null references public.profiles(id) on delete cascade,
  eligible_asset_code text not null references public.assets(code),
  eligible_balance numeric not null check (eligible_balance >= 0),
  profit_usd numeric not null,
  status text not null default 'calculated' check (status in ('calculated', 'posted')),
  ledger_entry_id uuid,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operation_id, investor_id, eligible_asset_code)
);

-- Per-closing profit division: every partial or full closing divides its net
-- P&L among the start-snapshot investors and posts each share to the USD profit
-- ledger exactly once, before the operation as a whole is finalized.
create table if not exists public.operation_closing_allocations (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.operations(id) on delete cascade,
  tranche_number integer not null check (tranche_number > 0),
  investor_id uuid not null references public.profiles(id) on delete cascade,
  eligible_asset_code text not null references public.assets(code),
  eligible_balance numeric not null check (eligible_balance >= 0),
  eligible_value_usd numeric not null check (eligible_value_usd >= 0),
  share_pct numeric not null check (share_pct >= 0),
  profit_usd numeric not null,
  status text not null default 'posted' check (status in ('posted')),
  created_at timestamptz not null default now(),
  unique (operation_id, tranche_number, investor_id)
);

create table if not exists public.investor_asset_ledger (
  id uuid primary key default gen_random_uuid(),
  investor_id uuid not null references public.profiles(id) on delete cascade,
  asset_code text not null references public.assets(code),
  amount numeric not null check (amount > 0),
  entry_type text not null check (
    entry_type in ('deposit_credit', 'capital_adjustment', 'profit_allocation', 'withdrawal_payment')
  ),
  direction text not null check (direction in ('increase', 'decrease')),
  balance_category text not null check (balance_category in ('capital', 'profit')),
  description text,
  reference text,
  operation_id uuid references public.operations(id),
  request_id uuid,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.fund_asset_ledger (
  id uuid primary key default gen_random_uuid(),
  asset_code text not null references public.assets(code),
  amount numeric not null check (amount > 0),
  direction text not null check (direction in ('increase', 'decrease')),
  movement_type text not null check (
    movement_type in ('custody_receipt', 'custody_release', 'vault_transfer',
                      'settlement_in', 'settlement_out', 'reconciliation_entry')
  ),
  description text,
  reference text,
  operation_id uuid references public.operations(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.deposit_requests (
  id uuid primary key default gen_random_uuid(),
  investor_id uuid not null references public.profiles(id) on delete cascade,
  asset_code text not null references public.assets(code),
  amount numeric not null check (amount > 0),
  reference text not null check (length(btrim(reference)) > 0),
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text,
  processed_by uuid references public.profiles(id),
  processed_at timestamptz,
  ledger_entry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  investor_id uuid not null references public.profiles(id) on delete cascade,
  withdrawal_type text not null check (withdrawal_type in ('capital', 'profit')),
  asset_code text not null references public.assets(code),
  amount numeric not null check (amount > 0),
  note text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'paid', 'cancelled')),
  admin_note text,
  payment_reference text,
  processed_by uuid references public.profiles(id),
  processed_at timestamptz,
  paid_by uuid references public.profiles(id),
  paid_at timestamptz,
  ledger_entry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  actor_email text,
  actor_name text,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  summary text,
  reference text,
  details jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_daily_price_rates_date on public.daily_price_rates(rate_date desc, asset_code);
create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_ledger_investor on public.investor_asset_ledger(investor_id, created_at desc);
create index if not exists idx_ledger_operation on public.investor_asset_ledger(operation_id);
create index if not exists idx_fund_ledger_created on public.fund_asset_ledger(created_at desc);
create index if not exists idx_operations_status on public.operations(status);
create index if not exists idx_operations_created on public.operations(created_at desc);
create index if not exists idx_expenses_operation on public.operation_expenses(operation_id);
create index if not exists idx_snapshots_operation on public.operation_balance_snapshots(operation_id);
create index if not exists idx_snapshots_investor on public.operation_balance_snapshots(investor_id);
create index if not exists idx_allocations_operation on public.profit_allocations(operation_id);
create index if not exists idx_allocations_investor on public.profit_allocations(investor_id);
create index if not exists idx_closing_allocations_operation on public.operation_closing_allocations(operation_id);
create index if not exists idx_closing_allocations_investor on public.operation_closing_allocations(investor_id);
create index if not exists idx_deposits_investor on public.deposit_requests(investor_id, created_at desc);
create index if not exists idx_deposits_status on public.deposit_requests(status);
create index if not exists idx_withdrawals_investor on public.withdrawal_requests(investor_id, created_at desc);
create index if not exists idx_withdrawals_status on public.withdrawal_requests(status);
create index if not exists idx_audit_created on public.audit_logs(created_at desc);
create index if not exists idx_invitations_email on public.invitations(lower(email));

-- ---------------------------------------------------------------------------
-- 3. Role predicates & profile bootstrap
-- ---------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return auth.uid() is not null
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin' and p.is_active = true
    );
end;
$$;

create or replace function public.is_active_investor()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  return auth.uid() is not null
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'investor' and p.is_active = true
    );
end;
$$;

-- Broker lot sizing by metal: gold 1.0 lot = 100 oz (min step 0.001 = 0.1 oz),
-- silver 1.0 lot = 5,000 oz (min step 0.01 = 50 oz).
create or replace function public.oz_per_lot(p_asset_code text)
returns numeric
language sql
immutable
as $$
  select case p_asset_code
    when 'XAU' then 100::numeric
    when 'XAG' then 5000::numeric
    else null::numeric
  end;
$$;

-- Minimum lot entry / increment by metal: silver 0.01, gold 0.001.
create or replace function public.lot_step(p_asset_code text)
returns numeric
language sql
immutable
as $$
  select case p_asset_code
    when 'XAG' then 0.01::numeric
    when 'XAU' then 0.001::numeric
    else null::numeric
  end;
$$;

-- ---------------------------------------------------------------------------
-- Broker lot basis: 'oz' (legacy broker lots) or 'metric' (kg extra unit).
-- The P&L formula is identical in both: broker price difference x (lots x
-- units_per_lot), where the broker price is quoted per that same unit.
--   oz:     XAG 1.0 lot = 5,000 oz (step 0.01 = 50 oz), price USD/oz
--           XAU 1.0 lot =   100 oz (step 0.001 = 0.1 oz), price USD/oz
--   metric: XAG 1.0 lot = 1 kg (step 0.001 = 0.001 kg = 1 g), price USD/kg
--           XAU 1.0 lot = 1 kg (step 0.001 = 0.001 kg = 1 g), price USD/kg
-- ---------------------------------------------------------------------------
create or replace function public.hedge_lot_step(p_asset_code text, p_lot_basis text default 'oz')
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(nullif(btrim(p_lot_basis), ''), 'oz') = 'metric' then 0.001::numeric
    else public.lot_step(p_asset_code)
  end;
$$;

create or replace function public.hedge_units_per_lot(p_asset_code text, p_lot_basis text default 'oz')
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(nullif(btrim(p_lot_basis), ''), 'oz') = 'metric'
      then case p_asset_code when 'XAG' then 1::numeric when 'XAU' then 1::numeric else null::numeric end
    else public.oz_per_lot(p_asset_code)
  end;
$$;

create or replace function public.hedge_price_unit(p_asset_code text, p_lot_basis text default 'oz')
returns text
language sql
immutable
as $$
  select case
    when coalesce(nullif(btrim(p_lot_basis), ''), 'oz') = 'metric'
      then case p_asset_code when 'XAG' then 'USD/kg' when 'XAU' then 'USD/kg' else null::text end
    else 'USD/oz'::text
  end;
$$;

create or replace function public.hedge_equivalent_kg(p_asset_code text, p_lot_basis text default 'oz', p_lots numeric default 0)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(nullif(btrim(p_lot_basis), ''), 'oz') = 'metric' then round(coalesce(p_lots, 0), 4)
    else round(coalesce(p_lots, 0) * public.oz_per_lot(p_asset_code) / 32.1507466, 4)
  end;
$$;

-- Ounce equivalent of the hedge for reporting only (P&L always uses hedgeUnits
-- = lots * units_per_lot times the broker price difference in brokerPriceUnit).
create or replace function public.hedge_to_ounces(p_asset_code text, p_lot_basis text default 'oz', p_lots numeric default 0)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(nullif(btrim(p_lot_basis), ''), 'oz') = 'metric' then round(coalesce(p_lots, 0) * 32.1507466, 4)
    else coalesce(p_lots, 0) * public.oz_per_lot(p_asset_code)
  end;
$$;

-- Every new auth user gets an investor profile; role from client metadata is ignored.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, phone, full_name, role, is_active)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    case
      when nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', new.phone)), '') ~ '^\+9647[0-9]{9}$'
        then nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', new.phone)), '')
      else null
    end,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), ''),
    'investor',
    true
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.guard_profile_privileged_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- SQL / service_role (no JWT claim) may promote admins; clients may not.
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email
       or new.phone is distinct from old.phone then
      raise exception 'Only an administrator can change role, email, phone, or active status.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_privileged_fields on public.profiles;
create trigger guard_profile_privileged_fields
  before update on public.profiles
  for each row execute function public.guard_profile_privileged_fields();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
drop trigger if exists trg_operations_updated_at on public.operations;
create trigger trg_operations_updated_at before update on public.operations
  for each row execute function public.set_updated_at();
drop trigger if exists trg_deposits_updated_at on public.deposit_requests;
create trigger trg_deposits_updated_at before update on public.deposit_requests
  for each row execute function public.set_updated_at();
drop trigger if exists trg_withdrawals_updated_at on public.withdrawal_requests;
create trigger trg_withdrawals_updated_at before update on public.withdrawal_requests
  for each row execute function public.set_updated_at();
drop trigger if exists trg_allocations_updated_at on public.profit_allocations;
create trigger trg_allocations_updated_at before update on public.profit_allocations
  for each row execute function public.set_updated_at();
drop trigger if exists trg_invitations_updated_at on public.invitations;
create trigger trg_invitations_updated_at before update on public.invitations
  for each row execute function public.set_updated_at();
drop trigger if exists trg_daily_price_rates_updated_at on public.daily_price_rates;
create trigger trg_daily_price_rates_updated_at before update on public.daily_price_rates
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Row Level Security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.assets enable row level security;
alter table public.daily_price_rates enable row level security;
alter table public.app_meta enable row level security;
alter table public.invitations enable row level security;
alter table public.operations enable row level security;
alter table public.operation_expenses enable row level security;
alter table public.operation_partial_closings enable row level security;
alter table public.operation_balance_snapshots enable row level security;
alter table public.profit_allocations enable row level security;
alter table public.operation_closing_allocations enable row level security;
alter table public.investor_asset_ledger enable row level security;
alter table public.fund_asset_ledger enable row level security;
alter table public.deposit_requests enable row level security;
alter table public.withdrawal_requests enable row level security;
alter table public.audit_logs enable row level security;

-- Profiles
drop policy if exists "profiles_select_self" on public.profiles;
drop policy if exists "profiles_select_admin" on public.profiles;
drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_select_self" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_select_admin" on public.profiles
  for select using (public.is_admin());
create policy "profiles_update_self" on public.profiles
  for update using (auth.uid() = id)
  with check (auth.uid() = id and role = 'investor' and is_active = true);

-- Assets
drop policy if exists "assets_select_active" on public.assets;
drop policy if exists "assets_admin_all" on public.assets;
create policy "assets_select_active" on public.assets
  for select using (is_active = true or public.is_admin());
create policy "assets_admin_all" on public.assets
  for all using (public.is_admin()) with check (public.is_admin());

-- Investor-owned reads + requests
drop policy if exists "ledger_select_own" on public.investor_asset_ledger;
drop policy if exists "ledger_admin_all" on public.investor_asset_ledger;
create policy "ledger_select_own" on public.investor_asset_ledger
  for select using (investor_id = auth.uid());
create policy "ledger_admin_all" on public.investor_asset_ledger
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "deposits_select_own" on public.deposit_requests;
drop policy if exists "deposits_insert_own" on public.deposit_requests;
drop policy if exists "deposits_admin_all" on public.deposit_requests;
create policy "deposits_select_own" on public.deposit_requests
  for select using (investor_id = auth.uid());
create policy "deposits_insert_own" on public.deposit_requests
  for insert with check (
    investor_id = auth.uid() and public.is_active_investor()
    and amount > 0 and status = 'pending' and length(btrim(reference)) > 0
  );
create policy "deposits_admin_all" on public.deposit_requests
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "withdrawals_select_own" on public.withdrawal_requests;
drop policy if exists "withdrawals_insert_own" on public.withdrawal_requests;
drop policy if exists "withdrawals_admin_all" on public.withdrawal_requests;
create policy "withdrawals_select_own" on public.withdrawal_requests
  for select using (investor_id = auth.uid());
create policy "withdrawals_insert_own" on public.withdrawal_requests
  for insert with check (
    investor_id = auth.uid() and public.is_active_investor()
    and amount > 0 and status = 'pending'
    and withdrawal_type in ('capital', 'profit')
  );
create policy "withdrawals_admin_all" on public.withdrawal_requests
  for all using (public.is_admin()) with check (public.is_admin());

-- Operations & related records visible to admins, or investors with a stake
drop policy if exists "operations_select_visible" on public.operations;
drop policy if exists "operations_admin_all" on public.operations;
create policy "operations_select_visible" on public.operations
  for select using (
    exists (
      select 1 from public.operation_balance_snapshots s
      where s.operation_id = operations.id and s.investor_id = auth.uid()
    )
    or exists (
      select 1 from public.profit_allocations a
      where a.operation_id = operations.id and a.investor_id = auth.uid()
    )
  );
create policy "operations_admin_all" on public.operations
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "snapshots_select_own" on public.operation_balance_snapshots;
drop policy if exists "snapshots_admin_all" on public.operation_balance_snapshots;
create policy "snapshots_select_own" on public.operation_balance_snapshots
  for select using (investor_id = auth.uid());
create policy "snapshots_admin_all" on public.operation_balance_snapshots
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "allocations_select_own" on public.profit_allocations;
drop policy if exists "allocations_admin_all" on public.profit_allocations;
create policy "allocations_select_own" on public.profit_allocations
  for select using (investor_id = auth.uid());
create policy "allocations_admin_all" on public.profit_allocations
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "closing_allocations_select_own" on public.operation_closing_allocations;
drop policy if exists "closing_allocations_admin_all" on public.operation_closing_allocations;
create policy "closing_allocations_select_own" on public.operation_closing_allocations
  for select using (investor_id = auth.uid());
create policy "closing_allocations_admin_all" on public.operation_closing_allocations
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "expenses_select_visible" on public.operation_expenses;
drop policy if exists "expenses_admin_all" on public.operation_expenses;
create policy "expenses_select_visible" on public.operation_expenses
  for select using (
    exists (
      select 1 from public.operation_balance_snapshots s
      where s.operation_id = operation_expenses.operation_id and s.investor_id = auth.uid()
    )
  );
create policy "expenses_admin_all" on public.operation_expenses
  for all using (public.is_admin()) with check (public.is_admin());

-- Admin-only tables
do $$
declare
  t text;
begin
  foreach t in array array[
    'fund_asset_ledger', 'operation_partial_closings', 'audit_logs', 'invitations', 'app_meta',
    'daily_price_rates'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format(
      'create policy %I on public.%I for all using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_all', t
    );
  end loop;
end $$;

grant usage on schema public to anon, authenticated, service_role;
grant select on all tables in schema public to anon, authenticated, service_role;
grant insert, update, delete on all tables in schema public to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Immutability and monotonic lifecycle guards
-- ---------------------------------------------------------------------------

create or replace function public.prevent_financial_row_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception '% rows are append-only.', tg_table_name;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'investor_asset_ledger', 'fund_asset_ledger', 'operation_balance_snapshots',
    'operation_expenses', 'operation_partial_closings', 'operation_closing_allocations', 'audit_logs'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_immutable', t);
    execute format(
      'create trigger %I before update or delete on public.%I for each row execute function public.prevent_financial_row_mutation()',
      t || '_immutable', t
    );
  end loop;
end $$;

create or replace function public.guard_allocation_update()
returns trigger
language plpgsql
as $$
begin
  if old.status = 'posted'
     or new.status <> 'posted'
     or new.operation_id is distinct from old.operation_id
     or new.investor_id is distinct from old.investor_id
     or new.eligible_asset_code is distinct from old.eligible_asset_code
     or new.eligible_balance is distinct from old.eligible_balance
     or new.profit_usd is distinct from old.profit_usd
     or new.created_at is distinct from old.created_at then
    raise exception 'Profit allocations are immutable except for a single calculated -> posted transition.';
  end if;
  return new;
end;
$$;

drop trigger if exists allocation_posting_only on public.profit_allocations;
create trigger allocation_posting_only before update on public.profit_allocations
  for each row execute function public.guard_allocation_update();
drop trigger if exists allocation_no_delete on public.profit_allocations;
create trigger allocation_no_delete before delete on public.profit_allocations
  for each row execute function public.prevent_financial_row_mutation();

create or replace function public.guard_operation_status()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    if not (
      (old.status = 'draft' and new.status in ('planned', 'active')) or
      (old.status = 'planned' and new.status = 'active') or
      (old.status = 'active' and new.status in ('closing', 'closed')) or
      (old.status = 'closing' and new.status = 'closed')
    ) then
      raise exception 'Invalid operation status transition: % -> %.', old.status, new.status;
    end if;
    if new.status in ('active', 'closing', 'closed') and new.started_at is null then
      raise exception 'started_at is required once an operation is active.';
    end if;
    if new.status = 'closed' and new.closed_at is null then
      raise exception 'closed_at is required when closing an operation.';
    end if;
  end if;
  if old.started_at is not null and new.started_at is distinct from old.started_at then
    raise exception 'started_at is immutable once set.';
  end if;
  if old.closed_at is not null and new.closed_at is distinct from old.closed_at then
    raise exception 'closed_at is immutable once set.';
  end if;
  if old.status = 'closed' and new.gross_result_usd is distinct from old.gross_result_usd then
    raise exception 'gross_result_usd is immutable once an operation is closed.';
  end if;
  if old.profit_posted = true and new.profit_posted = false then
    raise exception 'profit_posted cannot be reverted.';
  end if;
  return new;
end;
$$;

drop trigger if exists operation_monotonic_status on public.operations;
create trigger operation_monotonic_status before update on public.operations
  for each row execute function public.guard_operation_status();

create or replace function public.guard_deposit_status()
returns trigger
language plpgsql
as $$
begin
  if new.investor_id is distinct from old.investor_id
     or new.asset_code is distinct from old.asset_code
     or new.amount is distinct from old.amount
     or new.reference is distinct from old.reference
     or new.created_at is distinct from old.created_at then
    raise exception 'Deposit request core fields are immutable.';
  end if;
  if new.status is distinct from old.status then
    if not (old.status = 'pending' and new.status in ('approved', 'rejected')) then
      raise exception 'Invalid deposit status transition: % -> %.', old.status, new.status;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists deposit_monotonic_status on public.deposit_requests;
create trigger deposit_monotonic_status before update on public.deposit_requests
  for each row execute function public.guard_deposit_status();

create or replace function public.guard_withdrawal_status()
returns trigger
language plpgsql
as $$
begin
  if new.investor_id is distinct from old.investor_id
     or new.asset_code is distinct from old.asset_code
     or new.amount is distinct from old.amount
     or new.withdrawal_type is distinct from old.withdrawal_type
     or new.created_at is distinct from old.created_at then
    raise exception 'Withdrawal request core fields are immutable.';
  end if;
  if new.status is distinct from old.status then
    if not (
      (old.status = 'pending' and new.status in ('approved', 'rejected', 'cancelled')) or
      (old.status = 'approved' and new.status in ('paid', 'cancelled'))
    ) then
      raise exception 'Invalid withdrawal status transition: % -> %.', old.status, new.status;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists withdrawal_monotonic_status on public.withdrawal_requests;
create trigger withdrawal_monotonic_status before update on public.withdrawal_requests
  for each row execute function public.guard_withdrawal_status();

-- ---------------------------------------------------------------------------
-- 6. Authoritative RPCs
-- ---------------------------------------------------------------------------

create or replace function public.write_audit_log(
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text,
  p_reference text default null,
  p_details jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
begin
  if auth.uid() is not null then
    select * into v_actor from public.profiles where id = auth.uid();
  end if;
  insert into public.audit_logs (
    actor_id, actor_email, actor_name, action, entity_type,
    entity_id, summary, reference, details, created_at
  )
  values (
    auth.uid(), v_actor.email, v_actor.full_name, p_action, p_entity_type,
    p_entity_id, p_summary, p_reference, p_details, now()
  );
end;
$$;

-- Divide one closing's net P&L among the start-snapshot investors and post each
-- share to the audited USD profit ledger immediately. Cent drift goes to the last row.
create or replace function public.post_operation_closing_allocations(
  p_operation_id uuid,
  p_tranche_number integer,
  p_profit_usd numeric,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_eligible_total numeric;
  v_group_count integer;
  v_idx integer := 0;
  v_allocated numeric := 0;
  v_share numeric;
  v_value numeric;
  v_allocation_id uuid;
  v_shares jsonb := '[]'::jsonb;
  r record;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can divide operation profit.';
  end if;
  select * into v_op from public.operations where id = p_operation_id;
  if not found then
    raise exception 'Operation not found.';
  end if;

  select coalesce(sum(coalesce(s.eligible_value_usd, s.eligible_balance * s.valuation_price_usd)), 0),
         count(*)
    into v_eligible_total, v_group_count
    from public.operation_balance_snapshots s
    where s.operation_id = p_operation_id and s.eligible_balance > 0;

  if v_group_count = 0 or v_eligible_total <= 0 then
    raise exception 'No positive eligible start balances found for this operation. Add investors and approve a deposit in % before Start & snapshot.', v_op.asset_code;
  end if;

  for r in
    select s.*, p.full_name, p.email
    from public.operation_balance_snapshots s
    join public.profiles p on p.id = s.investor_id
    where s.operation_id = p_operation_id and s.eligible_balance > 0
    order by s.investor_id, s.asset_code
  loop
    v_idx := v_idx + 1;
    v_value := coalesce(r.eligible_value_usd, r.eligible_balance * r.valuation_price_usd);
    if v_idx = v_group_count then
      v_share := round(p_profit_usd - v_allocated, 2);
    else
      v_share := round(p_profit_usd * v_value / v_eligible_total, 2);
      v_allocated := v_allocated + v_share;
    end if;

    insert into public.operation_closing_allocations (
      operation_id, tranche_number, investor_id, eligible_asset_code,
      eligible_balance, eligible_value_usd, share_pct, profit_usd
    ) values (
      p_operation_id, p_tranche_number, r.investor_id, r.asset_code,
      r.eligible_balance, v_value, round(100 * v_value / v_eligible_total, 4), v_share
    )
    returning id into v_allocation_id;

    if v_share <> 0 then
      insert into public.investor_asset_ledger (
        investor_id, asset_code, amount, entry_type, direction, balance_category,
        description, operation_id, request_id, created_by
      ) values (
        r.investor_id, 'USD', abs(v_share), 'profit_allocation',
        case when v_share >= 0 then 'increase' else 'decrease' end, 'profit',
        coalesce(p_label, format('Operation #%s closing #%s profit allocation', v_op.operation_number, p_tranche_number)),
        p_operation_id, v_allocation_id, auth.uid()
      );
    end if;

    v_shares := v_shares || jsonb_build_array(jsonb_build_object(
      'investorId', r.investor_id,
      'investorName', nullif(btrim(r.full_name), ''),
      'email', r.email,
      'eligibleAssetCode', r.asset_code,
      'eligibleBalance', r.eligible_balance,
      'eligibleValueUsd', v_value,
      'sharePct', round(100 * v_value / v_eligible_total, 4),
      'profitUsd', v_share
    ));
  end loop;

  return v_shares;
end;
$$;

create or replace function public.submit_withdrawal_request(
  p_asset_code text,
  p_amount numeric,
  p_withdrawal_type text,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_investor_id uuid := auth.uid();
  v_asset_code text;
  v_balance numeric;
  v_reserved numeric;
  v_id uuid;
begin
  if not public.is_active_investor() then
    raise exception 'Only an active investor can submit withdrawal requests.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
  end if;
  if p_withdrawal_type not in ('capital', 'profit') then
    raise exception 'Withdrawal type must be capital or profit.';
  end if;
  v_asset_code := case when p_withdrawal_type = 'profit' then 'USD' else p_asset_code end;
  if not exists (select 1 from public.assets where code = v_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', v_asset_code;
  end if;

  -- Serialize concurrent requests by this investor.
  perform 1 from public.profiles where id = v_investor_id for update;

  select coalesce(sum(case when l.direction = 'increase' then l.amount else -l.amount end), 0)
    into v_balance
    from public.investor_asset_ledger l
    where l.investor_id = v_investor_id
      and l.asset_code = v_asset_code
      and l.balance_category = p_withdrawal_type;

  select coalesce(sum(w.amount), 0)
    into v_reserved
    from public.withdrawal_requests w
    where w.investor_id = v_investor_id
      and w.asset_code = v_asset_code
      and w.withdrawal_type = p_withdrawal_type
      and w.status in ('pending', 'approved');

  if v_balance - v_reserved < p_amount then
    raise exception 'Insufficient available % % balance (balance: %, reserved: %).',
      v_asset_code, p_withdrawal_type, v_balance, v_reserved;
  end if;

  insert into public.withdrawal_requests (
    investor_id, withdrawal_type, asset_code, amount, note, status, created_at
  )
  values (
    v_investor_id, p_withdrawal_type, v_asset_code, p_amount, p_note, 'pending', now()
  )
  returning id into v_id;

  perform public.write_audit_log(
    'withdrawal_request_submitted', 'withdrawal_requests', v_id,
    format('Investor requested %s %s (%s)', p_amount, v_asset_code, p_withdrawal_type)
  );
  return v_id;
end;
$$;

create or replace function public.review_withdrawal_request(
  p_request_id uuid,
  p_decision text,
  p_admin_note text default null,
  p_payment_reference text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w public.withdrawal_requests%rowtype;
  v_balance numeric;
  v_reserved numeric;
  v_ledger_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can review withdrawals.';
  end if;
  if p_decision not in ('approve', 'reject', 'pay', 'cancel') then
    raise exception 'Invalid withdrawal decision.';
  end if;

  select * into v_w
    from public.withdrawal_requests
    where id = p_request_id
    for update;
  if not found then
    raise exception 'Withdrawal request not found.';
  end if;

  if p_decision = 'approve' then
    if v_w.status <> 'pending' then
      raise exception 'Only pending withdrawal requests can be approved.';
    end if;
    perform 1 from public.profiles where id = v_w.investor_id for update;

    select coalesce(sum(case when l.direction = 'increase' then l.amount else -l.amount end), 0)
      into v_balance
      from public.investor_asset_ledger l
      where l.investor_id = v_w.investor_id
        and l.asset_code = v_w.asset_code
        and l.balance_category = v_w.withdrawal_type;

    select coalesce(sum(w.amount), 0)
      into v_reserved
      from public.withdrawal_requests w
      where w.investor_id = v_w.investor_id
        and w.asset_code = v_w.asset_code
        and w.withdrawal_type = v_w.withdrawal_type
        and w.status in ('pending', 'approved')
        and w.id <> v_w.id;

    if v_balance - v_reserved < v_w.amount then
      raise exception 'Insufficient available % % balance (balance: %, reserved: %).',
        v_w.asset_code, v_w.withdrawal_type, v_balance, v_reserved;
    end if;

    update public.withdrawal_requests
      set status = 'approved', admin_note = coalesce(p_admin_note, admin_note),
          processed_by = auth.uid(), processed_at = now()
      where id = v_w.id;

  elsif p_decision = 'pay' then
    if v_w.status <> 'approved' then
      raise exception 'Only approved withdrawal requests can be paid.';
    end if;
    if p_payment_reference is null or length(btrim(p_payment_reference)) = 0 then
      raise exception 'A payment reference is required when confirming payment.';
    end if;
    perform 1 from public.profiles where id = v_w.investor_id for update;

    -- Ledger debit happens exactly once, on leaving 'approved'.
    select coalesce(sum(case when l.direction = 'increase' then l.amount else -l.amount end), 0)
      into v_balance
      from public.investor_asset_ledger l
      where l.investor_id = v_w.investor_id
        and l.asset_code = v_w.asset_code
        and l.balance_category = v_w.withdrawal_type;

    if v_balance < v_w.amount then
      raise exception 'Insufficient % % balance to pay withdrawal (balance: %).',
        v_w.asset_code, v_w.withdrawal_type, v_balance;
    end if;

    insert into public.investor_asset_ledger (
      investor_id, asset_code, amount, entry_type, direction, balance_category,
      description, reference, request_id, created_by, created_at
    )
    values (
      v_w.investor_id, v_w.asset_code, v_w.amount, 'withdrawal_payment', 'decrease',
      v_w.withdrawal_type,
      format('Withdrawal payment (%s)', v_w.withdrawal_type),
      p_payment_reference, v_w.id, auth.uid(), now()
    )
    returning id into v_ledger_id;

    update public.withdrawal_requests
      set status = 'paid', admin_note = coalesce(p_admin_note, admin_note),
          payment_reference = coalesce(p_payment_reference, payment_reference),
          paid_by = auth.uid(), paid_at = now(), ledger_entry_id = v_ledger_id
      where id = v_w.id;

  elsif p_decision = 'reject' then
    if v_w.status <> 'pending' then
      raise exception 'Only pending withdrawal requests can be rejected.';
    end if;
    update public.withdrawal_requests
      set status = 'rejected', admin_note = coalesce(p_admin_note, admin_note),
          processed_by = auth.uid(), processed_at = now()
      where id = v_w.id;

  elsif p_decision = 'cancel' then
    if v_w.status not in ('pending', 'approved') then
      raise exception 'Cannot cancel a % withdrawal request.', v_w.status;
    end if;
    update public.withdrawal_requests
      set status = 'cancelled', admin_note = coalesce(p_admin_note, admin_note),
          processed_by = auth.uid(), processed_at = now()
      where id = v_w.id;
  end if;

  perform public.write_audit_log(
    'withdrawal_reviewed', 'withdrawal_requests', v_w.id,
    format('Withdrawal %s -> %s', v_w.status, p_decision),
    p_payment_reference
  );
end;
$$;

create or replace function public.approve_deposit_request(
  p_deposit_id uuid,
  p_admin_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d public.deposit_requests%rowtype;
  v_ledger_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can approve deposits.';
  end if;

  select * into v_d from public.deposit_requests where id = p_deposit_id for update;
  if not found then
    raise exception 'Deposit request not found.';
  end if;
  if v_d.status <> 'pending' then
    raise exception 'Only pending deposit requests can be approved (current: %).', v_d.status;
  end if;

  insert into public.investor_asset_ledger (
    investor_id, asset_code, amount, entry_type, direction, balance_category,
    description, reference, request_id, created_by, created_at
  )
  values (
    v_d.investor_id, v_d.asset_code, v_d.amount, 'deposit_credit', 'increase', 'capital',
    format('Deposit approved (reference: %s)', v_d.reference),
    v_d.reference, v_d.id, auth.uid(), now()
  )
  returning id into v_ledger_id;

  update public.deposit_requests
    set status = 'approved', admin_note = coalesce(p_admin_note, admin_note),
        processed_by = auth.uid(), processed_at = now(), ledger_entry_id = v_ledger_id
    where id = v_d.id;

  perform public.write_audit_log(
    'deposit_approved', 'deposit_requests', v_d.id,
    format('Approved %s %s deposit (reference: %s)', v_d.amount, v_d.asset_code, v_d.reference)
  );
end;
$$;

create or replace function public.reject_deposit_request(
  p_deposit_id uuid,
  p_admin_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can reject deposits.';
  end if;

  update public.deposit_requests
    set status = 'rejected', admin_note = coalesce(p_admin_note, admin_note),
        processed_by = auth.uid(), processed_at = now()
    where id = p_deposit_id and status = 'pending';
  if not found then
    raise exception 'Pending deposit request not found.';
  end if;

  perform public.write_audit_log('deposit_rejected', 'deposit_requests', p_deposit_id, 'Deposit rejected');
end;
$$;

create or replace function public.record_investor_deposit(
  p_investor_id uuid,
  p_asset_code text,
  p_amount numeric,
  p_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ledger_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record investor deposits.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
  end if;
  if not exists (select 1 from public.profiles where id = p_investor_id and role = 'investor') then
    raise exception 'Investor not found.';
  end if;
  if not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', p_asset_code;
  end if;

  insert into public.investor_asset_ledger (
    investor_id, asset_code, amount, entry_type, direction, balance_category,
    description, created_by, created_at
  )
  values (
    p_investor_id, p_asset_code, p_amount, 'deposit_credit', 'increase', 'capital',
    coalesce(nullif(btrim(p_description), ''), 'Admin-recorded investor deposit'),
    auth.uid(), now()
  )
  returning id into v_ledger_id;

  perform public.write_audit_log(
    'investor_deposit_recorded', 'investor_asset_ledger', v_ledger_id,
    format('Credited %s %s capital to investor', p_amount, p_asset_code)
  );
  return v_ledger_id;
end;
$$;

create or replace function public.adjust_investor_capital(
  p_investor_id uuid,
  p_asset_code text,
  p_amount numeric,
  p_direction text,
  p_description text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_balance numeric;
  v_ledger_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can adjust investor capital.';
  end if;
  if p_direction not in ('increase', 'decrease') then
    raise exception 'Direction must be increase or decrease.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
  end if;
  if not exists (select 1 from public.profiles where id = p_investor_id and role = 'investor') then
    raise exception 'Investor not found.';
  end if;
  if not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', p_asset_code;
  end if;

  perform 1 from public.profiles where id = p_investor_id for update;

  if p_direction = 'decrease' then
    select coalesce(sum(
      case when l.direction = 'increase' then l.amount else -l.amount end
    ), 0) into v_current_balance
    from public.investor_asset_ledger l
    where l.investor_id = p_investor_id
      and l.asset_code = p_asset_code
      and l.balance_category = 'capital';

    if v_current_balance < p_amount then
      raise exception 'Insufficient capital balance for % (available: %).',
        p_asset_code, v_current_balance;
    end if;
  end if;

  insert into public.investor_asset_ledger (
    investor_id, asset_code, amount, entry_type, direction, balance_category,
    description, created_by, created_at
  )
  values (
    p_investor_id, p_asset_code, p_amount, 'capital_adjustment', p_direction, 'capital',
    coalesce(nullif(btrim(p_description), ''), format('Capital %s by admin', p_direction)),
    auth.uid(), now()
  )
  returning id into v_ledger_id;

  perform public.write_audit_log(
    'capital_adjusted', 'investor_asset_ledger', v_ledger_id,
    format('Capital %s %s %s', p_direction, p_amount, p_asset_code)
  );
  return v_ledger_id;
end;
$$;

create or replace function public.record_fund_receipt(
  p_asset_code text,
  p_amount numeric,
  p_description text default null,
  p_reference_number text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record fund receipts.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
  end if;
  if not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', p_asset_code;
  end if;

  insert into public.fund_asset_ledger (
    asset_code, amount, direction, movement_type, description, reference,
    created_by, created_at
  )
  values (
    p_asset_code, p_amount, 'increase', 'custody_receipt', p_description,
    p_reference_number, auth.uid(), now()
  )
  returning id into v_id;

  perform public.write_audit_log(
    'fund_receipt_recorded', 'fund_asset_ledger', v_id,
    format('Custody receipt %s %s', p_amount, p_asset_code), p_reference_number
  );
  return v_id;
end;
$$;

create or replace function public.record_fund_payment(
  p_asset_code text,
  p_amount numeric,
  p_movement_type text,
  p_description text default null,
  p_reference_number text default null,
  p_operation_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record fund movements.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
  end if;
  if p_movement_type not in (
    'custody_receipt', 'custody_release', 'vault_transfer',
    'settlement_in', 'settlement_out', 'reconciliation_entry'
  ) then
    raise exception 'Invalid fund movement type.';
  end if;
  if not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', p_asset_code;
  end if;

  insert into public.fund_asset_ledger (
    asset_code, amount, direction, movement_type, description, reference,
    operation_id, created_by, created_at
  )
  values (
    p_asset_code, p_amount,
    case when p_movement_type in ('custody_release', 'settlement_out') then 'decrease' else 'increase' end,
    p_movement_type, p_description, p_reference_number, p_operation_id, auth.uid(), now()
  )
  returning id into v_id;

  perform public.write_audit_log(
    'fund_movement_recorded', 'fund_asset_ledger', v_id,
    format('%s %s %s', p_movement_type, p_amount, p_asset_code), p_reference_number
  );
  return v_id;
end;
$$;

-- One-step Phase 1: create the Premium/Discount operation (name, generated number,
-- date), snapshot active investors' eligible capital, and save the entry details
-- in a single atomic action so the UI can present a clean two-step workflow.
-- Drop the legacy 8-argument signature so only the lot-basis-aware version exists.
drop function if exists public.create_and_record_operation(text, text, text, numeric, numeric, numeric, numeric, text);

create or replace function public.create_and_record_operation(
  p_title text,
  p_operation_type text,
  p_asset_code text,
  p_quantity numeric,
  p_local_entry numeric,
  p_broker_entry numeric,
  p_lots numeric,
  p_description text default null,
  p_lot_basis text default 'oz'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_number integer;
  v_short boolean;
  v_hedge_dir text;
  v_lot_basis text;
  v_units_per_lot numeric;
  v_lot_step numeric;
  v_price_unit text;
  v_hedge_unit text;
  v_equivalent_kg numeric;
  v_snapshot_count integer;
  v_details jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record operations.';
  end if;
  if p_title is null or length(btrim(p_title)) = 0 then
    raise exception 'Operation name is required.';
  end if;
  if p_operation_type not in ('local_sale_comex', 'local_purchase_comex') then
    raise exception 'This wizard records Premium (local_sale_comex) or Discount (local_purchase_comex) operations.';
  end if;
  if p_asset_code not in ('XAU', 'XAG')
     or not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Select XAU (gold) or XAG (silver) for Premium/Discount operations.';
  end if;
  if p_quantity is null or p_quantity <= 0
     or p_local_entry is null or p_local_entry <= 0
     or p_broker_entry is null or p_broker_entry < 0
     or p_lots is null or p_lots <= 0 then
    raise exception 'Enter a positive quantity, local entry price, broker lot size and a non-negative broker entry price.';
  end if;

  v_short := p_operation_type = 'local_sale_comex';
  v_hedge_dir := case when v_short then 'long' else 'short' end;
  v_lot_basis := coalesce(nullif(btrim(p_lot_basis), ''), 'oz');
  if v_lot_basis not in ('oz', 'metric') then
    raise exception 'Broker lot basis must be oz or metric.';
  end if;
  v_units_per_lot := public.hedge_units_per_lot(p_asset_code, v_lot_basis);
  v_lot_step := public.hedge_lot_step(p_asset_code, v_lot_basis);
  v_price_unit := public.hedge_price_unit(p_asset_code, v_lot_basis);
  v_hedge_unit := split_part(v_price_unit, '/', 2);
  v_equivalent_kg := public.hedge_equivalent_kg(p_asset_code, v_lot_basis, p_lots);
  if v_units_per_lot is null or v_lot_step is null or v_price_unit is null then
    raise exception 'Hedge lot sizing is defined only for XAU and XAG; operation asset is %.', p_asset_code;
  end if;
  if p_lots < v_lot_step
     or abs(p_lots / v_lot_step - round(p_lots / v_lot_step)) > 1e-6 then
    raise exception 'Broker lot size for % (% basis) must be at least % and a multiple of %.',
      p_asset_code, v_lot_basis, v_lot_step, v_lot_step;
  end if;

  -- Phase 1 entry details; local entry price also serves as the USD unit valuation price.
  -- Broker entry price is quoted in v_price_unit; hedge size is lots * v_units_per_lot.
  v_details := jsonb_build_object(
    'strategy', case when v_short then 'premium' else 'discount' end,
    'physicalSide', case when v_short then 'sell' else 'buy' end,
    'hedgeSide', case when v_short then 'buy' else 'sell' end,
    'short', v_short,
    'entryPhase', true,
    'lotBasis', v_lot_basis,
    'physicalUnit', case when p_asset_code = 'XAU' then 'g' else 'kg' end,
    'priceUnit', 'USD/' || case when p_asset_code = 'XAU' then 'g' else 'kg' end,
    'physicalQuantityKg', p_quantity,
    'localEntryPriceUsdPerKg', p_local_entry,
    'brokerLots', p_lots,
    'brokerEntryPriceUsdPerOz', p_broker_entry,
    'brokerEntryPrice', p_broker_entry,
    'brokerPriceUnit', v_price_unit,
    'hedgeUnit', v_hedge_unit,
    'effectiveHedgeDirection', v_hedge_dir,
    'ozPerLot', public.oz_per_lot(p_asset_code),
    'unitsPerLot', v_units_per_lot,
    'hedgeUnits', p_lots * v_units_per_lot,
    'hedgeOunces', public.hedge_to_ounces(p_asset_code, v_lot_basis, p_lots),
    'equivalentKg', v_equivalent_kg
  );

  insert into public.operations (
    title, operation_type, description, asset_code, quantity_used,
    valuation_price_usd, valuation_basis, status, trade_legs,
    created_by, started_at
  ) values (
    btrim(p_title), p_operation_type, nullif(btrim(coalesce(p_description, '')), ''),
    p_asset_code, p_quantity, p_local_entry, 'Local entry price (' || (v_details ->> 'priceUnit') || ')',
    'active', v_details, auth.uid(), now()
  )
  returning id, operation_number into v_id, v_number;

  insert into public.operation_balance_snapshots (
    operation_id, investor_id, asset_code, eligible_balance,
    valuation_price_usd, eligible_value_usd, captured_at
  )
  select
    v_id, l.investor_id, l.asset_code,
    sum(case when l.direction = 'increase' then l.amount else -l.amount end),
    p_local_entry,
    round(sum(case when l.direction = 'increase' then l.amount else -l.amount end) * p_local_entry, 2),
    now()
  from public.investor_asset_ledger l
  join public.profiles p on p.id = l.investor_id and p.role = 'investor' and p.is_active = true
  where l.asset_code = p_asset_code
    and l.balance_category = 'capital'
  group by l.investor_id, l.asset_code
  having sum(case when l.direction = 'increase' then l.amount else -l.amount end) > 0;

  get diagnostics v_snapshot_count = row_count;

  update public.operations
    set total_eligible_balance = (
      select coalesce(sum(eligible_balance), 0)
      from public.operation_balance_snapshots where operation_id = v_id
    )
  where id = v_id;

  perform public.write_audit_log(
    'operation_started', 'operations', v_id,
    format('Recorded operation #%s "%s" (%s, %s %s)', v_number, btrim(p_title), p_operation_type, p_quantity, v_details ->> 'physicalUnit')
  );
  perform public.write_audit_log(
    'trade_legs_saved', 'operations', v_id,
    format('Entry saved (%s %s @ %s %s local, %s lots / %s %s @ %s %s broker)',
      p_quantity, v_details ->> 'physicalUnit', p_local_entry, v_details ->> 'priceUnit',
      p_lots, p_lots * v_units_per_lot, v_hedge_unit, p_broker_entry, v_price_unit)
  );

  return jsonb_build_object(
    'id', v_id,
    'operation_number', v_number,
    'snapshotCount', v_snapshot_count,
    'tradeLegs', v_details
  );
end;
$$;

create or replace function public.start_operation(p_operation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can start operations.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status not in ('draft', 'planned') then
    raise exception 'Only draft or planned operations can be started (current: %).', v_op.status;
  end if;
  if v_op.valuation_price_usd is null or v_op.valuation_price_usd <= 0 then
    raise exception 'A positive USD valuation price is required before starting.';
  end if;

  -- Snapshot positive eligible capital of active investors for the operation asset.
  insert into public.operation_balance_snapshots (
    operation_id, investor_id, asset_code, eligible_balance,
    valuation_price_usd, eligible_value_usd, captured_at
  )
  select
    v_op.id,
    l.investor_id,
    l.asset_code,
    sum(case when l.direction = 'increase' then l.amount else -l.amount end),
    v_op.valuation_price_usd,
    round(sum(case when l.direction = 'increase' then l.amount else -l.amount end) * v_op.valuation_price_usd, 2),
    now()
  from public.investor_asset_ledger l
  join public.profiles p on p.id = l.investor_id and p.role = 'investor' and p.is_active = true
  where l.asset_code = v_op.asset_code
    and l.balance_category = 'capital'
  group by l.investor_id, l.asset_code
  having sum(case when l.direction = 'increase' then l.amount else -l.amount end) > 0;

  update public.operations
    set status = 'active', started_at = now(),
        total_eligible_balance = (
          select coalesce(sum(eligible_balance), 0)
          from public.operation_balance_snapshots
          where operation_id = v_op.id
        )
    where id = v_op.id;

  perform public.write_audit_log(
    'operation_started', 'operations', v_op.id,
    format('Started operation "%s"', v_op.title)
  );
end;
$$;

create or replace function public.close_operation(
  p_operation_id uuid,
  p_gross_result_usd numeric default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_gross numeric;
  v_expenses numeric;
  v_net_usd numeric;
  v_eligible_total numeric;
  v_group_count integer;
  v_idx integer := 0;
  v_allocated numeric := 0;
  v_share numeric;
  v_closing_alloc_count integer;
  v_expense_allocated numeric;
  v_expense_delta numeric;
  v_next_tranche integer;
  v_summary_share numeric;
  r record;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can close operations.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status not in ('active', 'closing') then
    raise exception 'Only active or closing operations can be closed (current: %).', v_op.status;
  end if;
  if exists (select 1 from public.profit_allocations where operation_id = v_op.id) then
    raise exception 'Profit allocations already exist for this operation.';
  end if;

  -- Gross result: explicit override, else partial tranches, else bank hedging, else jewelry, else trade legs.
  v_gross := p_gross_result_usd;
  if v_gross is null then
    if exists (select 1 from public.operation_partial_closings where operation_id = v_op.id) then
      select round(sum(net_after_commissions_usd), 2) into v_gross
        from public.operation_partial_closings where operation_id = v_op.id;
    elsif v_op.bank_hedging_details ? 'netProfitUsd' then
      v_gross := round((v_op.bank_hedging_details ->> 'netProfitUsd')::numeric, 2);
    elsif v_op.jewelry_details ? 'netJewelryResultUsd' then
      v_gross := round((v_op.jewelry_details ->> 'netJewelryResultUsd')::numeric, 2);
    elsif v_op.trade_legs ? 'netAfterCommissionsUsd' then
      v_gross := round((v_op.trade_legs ->> 'netAfterCommissionsUsd')::numeric, 2);
    else
      raise exception 'Save entry data and record a partial or full closing first, or enter a manual gross result USD (or jewelry/bank hedging details).';
    end if;
  end if;
  if v_op.gross_result_usd is not null and v_op.gross_result_usd <> v_gross then
    raise exception 'Recorded gross (%) differs from the close gross (%).', v_op.gross_result_usd, v_gross;
  end if;

  select coalesce(sum(coalesce(s.eligible_value_usd, s.eligible_balance * s.valuation_price_usd)), 0)
    into v_eligible_total
    from public.operation_balance_snapshots s
    where s.operation_id = v_op.id and s.eligible_balance > 0;

  select count(*) into v_group_count
    from public.operation_balance_snapshots
    where operation_id = v_op.id and eligible_balance > 0;

  if v_eligible_total <= 0 or v_group_count = 0 then
    raise exception 'No positive eligible start balances found for this operation.';
  end if;

  select coalesce(sum(e.usd_valuation), 0)
    into v_expenses
    from public.operation_expenses e
    where e.operation_id = v_op.id;
  v_net_usd := round(v_gross - v_expenses, 2);

  select count(*) into v_closing_alloc_count
    from public.operation_closing_allocations where operation_id = v_op.id;

  -- Per-closing P&L was already divided and posted to investor USD profit ledgers.
  -- Finalize by capturing any expenses added after the last recorded closing and
  -- writing one posted summary row per investor (no double posting).
  if v_closing_alloc_count > 0 then
    select coalesce(sum(coalesce((details ->> 'expensesDeductedUsd')::numeric, 0)), 0)
      into v_expense_allocated
      from public.operation_partial_closings where operation_id = v_op.id;
    v_expense_delta := round(v_expenses - v_expense_allocated, 2);
    if v_expense_delta <> 0 then
      select coalesce(max(tranche_number), 0) + 1 into v_next_tranche
        from public.operation_closing_allocations where operation_id = v_op.id;
      perform public.post_operation_closing_allocations(
        v_op.id, v_next_tranche, -v_expense_delta,
        format('Operation #%s extra expense adjustment', v_op.operation_number)
      );
    end if;

    update public.operations
      set status = 'closed', closed_at = now(),
          gross_result_usd = v_gross,
          net_result_usd = v_net_usd,
          total_expenses_usd = v_expenses,
          profit_posted = true, posted_at = now()
      where id = v_op.id;

    for r in
      select s.investor_id,
             s.asset_code as eligible_asset_code,
             s.eligible_balance,
             coalesce(s.eligible_value_usd, s.eligible_balance * s.valuation_price_usd) as eligible_value_usd
      from public.operation_balance_snapshots s
      where s.operation_id = v_op.id and s.eligible_balance > 0
      order by s.investor_id, s.asset_code
    loop
      select coalesce(sum(a.profit_usd), 0) into v_summary_share
        from public.operation_closing_allocations a
        where a.operation_id = v_op.id and a.investor_id = r.investor_id;
      insert into public.profit_allocations (
        operation_id, investor_id, eligible_asset_code, eligible_balance,
        profit_usd, status, posted_at, created_at
      ) values (
        v_op.id, r.investor_id, r.eligible_asset_code, r.eligible_balance,
        v_summary_share, 'posted', now(), now()
      );
    end loop;

    perform public.write_audit_log(
      'operation_closed', 'operations', v_op.id,
      format('Closed operation "%s" (gross: %s, expenses: %s, net: %s USD; per-closing shares already posted)',
        v_op.title, v_gross, v_expenses, v_net_usd)
    );
    return;
  end if;

  update public.operations
    set status = 'closed', closed_at = now(),
        gross_result_usd = v_gross,
        net_result_usd = v_net_usd,
        total_expenses_usd = v_expenses
    where id = v_op.id;

  -- Distribute net USD pro rata in exact cents; last row absorbs rounding drift.
  for r in
    select s.investor_id,
           s.asset_code as eligible_asset_code,
           s.eligible_balance,
           coalesce(s.eligible_value_usd, s.eligible_balance * s.valuation_price_usd) as eligible_value_usd
    from public.operation_balance_snapshots s
    where s.operation_id = v_op.id and s.eligible_balance > 0
    order by s.investor_id, s.asset_code
  loop
    v_idx := v_idx + 1;
    if v_idx = v_group_count then
      v_share := round(v_net_usd - v_allocated, 2);
    else
      v_share := round(v_net_usd * r.eligible_value_usd / v_eligible_total, 2);
      v_allocated := v_allocated + v_share;
    end if;

    insert into public.profit_allocations (
      operation_id, investor_id, eligible_asset_code, eligible_balance,
      profit_usd, status, created_at
    )
    values (
      v_op.id, r.investor_id, r.eligible_asset_code, r.eligible_balance,
      v_share, 'calculated', now()
    );
  end loop;

  perform public.write_audit_log(
    'operation_closed', 'operations', v_op.id,
    format('Closed operation "%s" (gross: %s, expenses: %s, net: %s USD)',
      v_op.title, v_gross, v_expenses, v_net_usd)
  );
end;
$$;

create or replace function public.approve_operation_profits(p_operation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_posted_ids uuid[];
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can post operation profits.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status <> 'closed' then
    raise exception 'Operation must be closed before posting profits (current: %).', v_op.status;
  end if;
  if v_op.profit_posted then
    -- Operations with per-closing allocations have already posted each share.
    return;
  end if;

  -- Flip only calculated rows in this call; each row is updated exactly once.
  with flipped as (
    update public.profit_allocations
      set status = 'posted', posted_at = now(), updated_at = now()
      where operation_id = v_op.id and status = 'calculated'
      returning id
  )
  select array_agg(id) into v_posted_ids from flipped;

  if coalesce(array_length(v_posted_ids, 1), 0) = 0 then
    raise exception 'No calculated allocations left to post.';
  end if;

  -- Insert one USD profit ledger entry per allocation and link it back.
  with inserted as (
    insert into public.investor_asset_ledger (
      investor_id, asset_code, amount, entry_type, direction, balance_category,
      description, operation_id, request_id, created_by, created_at
    )
    select
      a.investor_id,
      'USD',
      abs(a.profit_usd),
      'profit_allocation',
      case when a.profit_usd >= 0 then 'increase' else 'decrease' end,
      'profit',
      format('Operation #%s profit allocation', v_op.operation_number),
      v_op.id,
      a.id,
      auth.uid(),
      now()
    from public.profit_allocations a
    where a.id = any(v_posted_ids) and a.profit_usd <> 0
    returning id, request_id
  )
  update public.profit_allocations a
    set ledger_entry_id = i.id
    from inserted i
    where a.id = i.request_id;

  update public.operations
    set profit_posted = true, posted_at = now()
    where id = v_op.id;

  perform public.write_audit_log(
    'operation_profits_posted', 'operations', v_op.id,
    format('Posted profit allocations for operation "%s"', v_op.title)
  );
end;
$$;

create or replace function public.cancel_own_withdrawal_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w public.withdrawal_requests%rowtype;
begin
  if not public.is_active_investor() then
    raise exception 'Only an active investor can cancel withdrawal requests.';
  end if;
  select * into v_w from public.withdrawal_requests
    where id = p_request_id and investor_id = auth.uid() for update;
  if not found then
    raise exception 'Withdrawal request not found.';
  end if;
  if v_w.status not in ('pending', 'approved') then
    raise exception 'Cannot cancel a % withdrawal request.', v_w.status;
  end if;
  update public.withdrawal_requests
    set status = 'cancelled', processed_at = now()
    where id = v_w.id;
  perform public.write_audit_log(
    'withdrawal_cancelled_by_investor', 'withdrawal_requests', v_w.id,
    format('Investor cancelled %s %s withdrawal', v_w.amount, v_w.asset_code)
  );
end;
$$;

create or replace function public.add_operation_expense(
  p_operation_id uuid,
  p_description text,
  p_asset_code text,
  p_amount numeric,
  p_usd_valuation numeric
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record operation expenses.';
  end if;
  if p_description is null or length(btrim(p_description)) = 0 then
    raise exception 'Expense description is required.';
  end if;
  if p_amount is null or p_amount <= 0 or p_usd_valuation is null or p_usd_valuation < 0 then
    raise exception 'Amount must be positive and USD valuation non-negative.';
  end if;
  if not exists (select 1 from public.assets where code = p_asset_code and is_active = true) then
    raise exception 'Asset % is not active.', p_asset_code;
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status = 'closed' then
    raise exception 'Cannot add expenses to a closed operation.';
  end if;

  insert into public.operation_expenses (
    operation_id, description, asset_code, amount, usd_valuation, created_by
  )
  values (v_op.id, btrim(p_description), p_asset_code, p_amount, p_usd_valuation, auth.uid())
  returning id into v_id;

  update public.operations
    set total_expenses_usd = round(total_expenses_usd + p_usd_valuation, 2),
        net_result_usd = case
          when net_result_usd is not null then round(net_result_usd - p_usd_valuation, 2)
          else null
        end
    where id = v_op.id;

  perform public.write_audit_log(
    'operation_expense_added', 'operation_expenses', v_id,
    format('Expense %s %s (USD %s) on operation "%s"', p_amount, p_asset_code, p_usd_valuation, v_op.title)
  );
  return v_id;
end;
$$;

create or replace function public.save_operation_trade_legs(
  p_operation_id uuid,
  p_legs jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_short boolean;
  v_qty numeric;
  v_local_entry numeric;
  v_lots numeric;
  v_broker_entry numeric;
  v_hedge_dir text;
  v_lot_basis text;
  v_units_per_lot numeric;
  v_lot_step numeric;
  v_price_unit text;
  v_hedge_unit text;
  v_equivalent_kg numeric;
  v_existing_tranches integer;
  v_details jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can save entry data.';
  end if;
  if p_legs is null or jsonb_typeof(p_legs) <> 'object' then
    raise exception 'Entry data must be a JSON object.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status = 'closed' then
    raise exception 'Cannot modify entry data of a closed operation.';
  end if;

  -- Phase 1 (entry): local entry price, broker entry price, quantity and broker lots.
  -- Closing prices and commissions are entered later with each partial or full closing.
  v_short := coalesce((p_legs ->> 'short')::boolean, true);
  v_qty := (p_legs ->> 'physicalQuantityKg')::numeric;
  v_local_entry := (p_legs ->> 'localEntryPriceUsdPerKg')::numeric;
  v_lots := coalesce((p_legs ->> 'brokerLots')::numeric, 0);
  v_broker_entry := coalesce((p_legs ->> 'brokerEntryPriceUsdPerOz')::numeric, 0);
  v_hedge_dir := nullif(btrim(p_legs ->> 'hedgeDirection'), '');

  if v_qty is null or v_qty <= 0 or v_local_entry is null or v_local_entry < 0
     or v_lots <= 0 or v_broker_entry is null or v_broker_entry < 0 then
    raise exception 'Entry requires a positive quantity and broker lots, plus non-negative local and broker entry prices.';
  end if;
  if v_hedge_dir is not null and v_hedge_dir not in ('long', 'short') then
    raise exception 'hedgeDirection must be long or short.';
  end if;

  -- Premium (sell physical, buy broker hedge) -> long hedge;
  -- Discount (buy physical, sell broker hedge) -> short hedge.
  if v_hedge_dir is not null and v_hedge_dir <> (case when v_short then 'long' else 'short' end) then
    raise exception 'Premium requires a long (buy) broker hedge; discount requires a short (sell) broker hedge.';
  end if;
  v_hedge_dir := case when v_short then 'long' else 'short' end;
  v_lot_basis := coalesce(
    nullif(btrim(p_legs ->> 'lotBasis'), ''),
    nullif(btrim(v_op.trade_legs ->> 'lotBasis'), ''),
    'oz'
  );
  if v_lot_basis not in ('oz', 'metric') then
    raise exception 'Broker lot basis must be oz or metric.';
  end if;
  v_units_per_lot := public.hedge_units_per_lot(v_op.asset_code, v_lot_basis);
  v_lot_step := public.hedge_lot_step(v_op.asset_code, v_lot_basis);
  v_price_unit := public.hedge_price_unit(v_op.asset_code, v_lot_basis);
  v_hedge_unit := split_part(v_price_unit, '/', 2);
  v_equivalent_kg := public.hedge_equivalent_kg(v_op.asset_code, v_lot_basis, v_lots);
  if v_units_per_lot is null or v_lot_step is null or v_price_unit is null then
    raise exception 'Hedge lot sizing is defined only for XAU and XAG; operation asset is %.', v_op.asset_code;
  end if;
  if v_lots < v_lot_step
     or abs(v_lots / v_lot_step - round(v_lots / v_lot_step)) > 1e-6 then
    raise exception 'Broker lot size for % (% basis) must be at least % and a multiple of %.',
      v_op.asset_code, v_lot_basis, v_lot_step, v_lot_step;
  end if;

  select count(*) into v_existing_tranches
    from public.operation_partial_closings where operation_id = v_op.id;
  if v_existing_tranches > 0 and v_op.trade_legs is not null
     and (coalesce((v_op.trade_legs ->> 'short')::boolean, true) <> v_short
       or coalesce(nullif(btrim(v_op.trade_legs ->> 'lotBasis'), ''), 'oz') <> v_lot_basis
       or round((v_op.trade_legs ->> 'physicalQuantityKg')::numeric, 6) <> round(v_qty, 6)
       or round((v_op.trade_legs ->> 'localEntryPriceUsdPerKg')::numeric, 6) <> round(v_local_entry, 6)
       or round((v_op.trade_legs ->> 'brokerLots')::numeric, 6) <> round(v_lots, 6)
       or round((v_op.trade_legs ->> 'brokerEntryPriceUsdPerOz')::numeric, 6) <> round(v_broker_entry, 6)) then
    raise exception 'Entry prices, quantity, lot basis and lots are locked once closing tranches exist.';
  end if;

  v_details := jsonb_build_object(
    'strategy', case when v_short then 'premium' else 'discount' end,
    'physicalSide', case when v_short then 'sell' else 'buy' end,
    'hedgeSide', case when v_short then 'buy' else 'sell' end,
    'short', v_short,
    'entryPhase', true,
    'lotBasis', v_lot_basis,
    'physicalUnit', case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
    'priceUnit', 'USD/' || case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
    'physicalQuantityKg', v_qty,
    'localEntryPriceUsdPerKg', v_local_entry,
    'brokerLots', v_lots,
    'brokerEntryPriceUsdPerOz', v_broker_entry,
    'brokerEntryPrice', v_broker_entry,
    'brokerPriceUnit', v_price_unit,
    'hedgeUnit', v_hedge_unit,
    'effectiveHedgeDirection', v_hedge_dir,
    'ozPerLot', public.oz_per_lot(v_op.asset_code),
    'unitsPerLot', v_units_per_lot,
    'hedgeUnits', v_lots * v_units_per_lot,
    'hedgeOunces', public.hedge_to_ounces(v_op.asset_code, v_lot_basis, v_lots),
    'equivalentKg', v_equivalent_kg
  );

  -- No P&L until a closing (partial or full) is recorded; gross/net come from tranche sums.
  update public.operations
    set trade_legs = v_details,
        gross_result_usd = case when v_existing_tranches > 0 then gross_result_usd else null end,
        net_result_usd = case when v_existing_tranches > 0 then net_result_usd else null end
    where id = v_op.id;

  perform public.write_audit_log(
    'trade_legs_saved', 'operations', v_op.id,
    format('Entry saved (%s %s @ %s USD/%s local, %s lots / %s %s @ %s %s broker)',
           v_qty, case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
           v_local_entry, case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
           v_lots, v_lots * v_units_per_lot, v_hedge_unit, v_broker_entry, v_price_unit)
  );
  return v_details;
end;
$$;

create or replace function public.save_operation_jewelry_details(
  p_operation_id uuid,
  p_details jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_weight numeric;
  v_labor_cost numeric;
  v_labor_revenue numeric;
  v_scrap numeric;
  v_transport numeric;
  v_commission numeric;
  v_gross_labor numeric;
  v_net numeric;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can save jewelry details.';
  end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object' then
    raise exception 'Jewelry details must be a JSON object.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status = 'closed' then
    raise exception 'Cannot modify jewelry details of a closed operation.';
  end if;

  v_weight := (p_details ->> 'weightWithdrawnGrams')::numeric;
  v_labor_cost := coalesce((p_details ->> 'laborCostPerGramUsd')::numeric, 0);
  v_labor_revenue := coalesce((p_details ->> 'saleLaborPerGramUsd')::numeric, 0);
  v_scrap := coalesce((p_details ->> 'returnedScrapGrams')::numeric, 0);
  v_transport := coalesce((p_details ->> 'transportationUsd')::numeric, 0);
  v_commission := coalesce((p_details ->> 'commissionUsd')::numeric, 0);

  if v_weight is null or v_weight <= 0 or v_labor_cost < 0 or v_labor_revenue < 0
     or v_scrap < 0 or v_transport < 0 or v_commission < 0 then
    raise exception 'Invalid jewelry weights, rates or costs.';
  end if;

  v_gross_labor := round(v_weight * (v_labor_revenue - v_labor_cost), 2);
  v_net := round(v_gross_labor - v_transport - v_commission, 2);

  v_result := p_details || jsonb_build_object(
    'totalLaborCostUsd', round(v_weight * v_labor_cost, 2),
    'totalLaborRevenueUsd', round(v_weight * v_labor_revenue, 2),
    'grossLaborProfitUsd', v_gross_labor,
    'scrapVarianceGrams', round(v_scrap - v_weight, 2),
    'netJewelryResultUsd', v_net
  );

  update public.operations
    set jewelry_details = v_result,
        gross_result_usd = v_net,
        net_result_usd = round(v_net - total_expenses_usd, 2)
    where id = v_op.id;

  perform public.write_audit_log(
    'jewelry_details_saved', 'operations', v_op.id,
    format('Jewelry details saved (net result: %s USD)', v_net)
  );
  return v_result;
end;
$$;

create or replace function public.save_operation_bank_hedging_details(
  p_operation_id uuid,
  p_details jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_free_broker text;
  v_swap_broker text;
  v_buy_sell numeric;
  v_capital numeric;
  v_lots numeric;
  v_swap numeric;
  v_commissions numeric;
  v_net numeric;
  v_lot_basis text;
  v_units_per_lot numeric;
  v_lot_step numeric;
  v_price_unit text;
  v_hedge_unit text;
  v_equivalent_kg numeric;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can save bank hedging details.';
  end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object' then
    raise exception 'Bank hedging details must be a JSON object.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status = 'closed' then
    raise exception 'Cannot modify bank hedging details of a closed operation.';
  end if;

  v_free_broker := nullif(btrim(p_details ->> 'freeSwapBroker'), '');
  v_swap_broker := nullif(btrim(p_details ->> 'swapBroker'), '');
  v_buy_sell := (p_details ->> 'buySellProfitUsd')::numeric;
  v_capital := coalesce((p_details ->> 'capitalUsedUsd')::numeric, 0);
  v_lots := coalesce((p_details ->> 'brokerLots')::numeric, 0);
  -- Swap is global: the swap-paying broker applies it regardless of long or short position.
  -- Positive = swap received (credit); negative = swap paid (charge).
  v_swap := coalesce((p_details ->> 'swapUsd')::numeric, 0);
  v_commissions := round(
    coalesce((p_details ->> 'localCommissionUsd')::numeric, 0)
    + coalesce((p_details ->> 'brokerCommissionUsd')::numeric, 0), 2
  );

  if v_buy_sell is null or v_capital < 0 or v_lots < 0 or v_commissions < 0 then
    raise exception 'Invalid bank hedging profit, capital, lots or commissions.';
  end if;
  v_lot_basis := coalesce(
    nullif(btrim(p_details ->> 'lotBasis'), ''),
    nullif(btrim(v_op.trade_legs ->> 'lotBasis'), ''),
    nullif(btrim(v_op.bank_hedging_details ->> 'lotBasis'), ''),
    'oz'
  );
  if v_lot_basis not in ('oz', 'metric') then
    raise exception 'Broker lot basis must be oz or metric.';
  end if;
  v_units_per_lot := public.hedge_units_per_lot(v_op.asset_code, v_lot_basis);
  v_lot_step := public.hedge_lot_step(v_op.asset_code, v_lot_basis);
  v_price_unit := public.hedge_price_unit(v_op.asset_code, v_lot_basis);
  v_hedge_unit := split_part(v_price_unit, '/', 2);
  v_equivalent_kg := public.hedge_equivalent_kg(v_op.asset_code, v_lot_basis, v_lots);
  if v_units_per_lot is null or v_lot_step is null or v_price_unit is null then
    raise exception 'Hedge lot sizing is defined only for XAU and XAG; operation asset is %.', v_op.asset_code;
  end if;
  if v_lots > 0 and (v_lots < v_lot_step
     or abs(v_lots / v_lot_step - round(v_lots / v_lot_step)) > 1e-6) then
    raise exception 'Broker lot size for % (% basis) must be at least % and a multiple of %.',
      v_op.asset_code, v_lot_basis, v_lot_step, v_lot_step;
  end if;

  v_net := round(v_buy_sell + v_swap - v_commissions, 2);

  v_result := p_details || jsonb_build_object(
    'freeSwapBroker', v_free_broker,
    'swapBroker', v_swap_broker,
    'buySellProfitUsd', v_buy_sell,
    'capitalUsedUsd', v_capital,
    'brokerLots', v_lots,
    'lotBasis', v_lot_basis,
    'brokerPriceUnit', v_price_unit,
    'hedgeUnit', v_hedge_unit,
    'ozPerLot', public.oz_per_lot(v_op.asset_code),
    'unitsPerLot', v_units_per_lot,
    'hedgeUnits', v_lots * v_units_per_lot,
    'hedgeOunces', public.hedge_to_ounces(v_op.asset_code, v_lot_basis, v_lots),
    'equivalentKg', v_equivalent_kg,
    'swapUsd', v_swap,
    'swapBasis', 'global_regardless_of_position',
    'totalCommissionsUsd', v_commissions,
    'netProfitUsd', v_net
  );

  update public.operations
    set bank_hedging_details = v_result,
        gross_result_usd = v_net,
        net_result_usd = round(v_net - total_expenses_usd, 2)
    where id = v_op.id;

  perform public.write_audit_log(
    'bank_hedging_details_saved', 'operations', v_op.id,
    format('Bank hedging saved (buy/sell: %s, global swap: %s, commissions: %s, net: %s USD)',
           v_buy_sell, v_swap, v_commissions, v_net)
  );
  return v_result;
end;
$$;

create or replace function public.record_operation_partial_closing(
  p_operation_id uuid,
  p_legs jsonb,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_op public.operations%rowtype;
  v_tranche integer;
  v_qty numeric;
  v_lots numeric;
  v_closed_qty numeric;
  v_closed_lots numeric;
  v_short boolean;
  v_physical numeric;
  v_hedge numeric;
  v_commissions numeric;
  v_net_after numeric;
  v_buy_sell numeric;
  v_swap numeric;
  v_capital numeric;
  v_lot_basis text;
  v_units_per_lot numeric;
  v_lot_step numeric;
  v_price_unit text;
  v_hedge_unit text;
  v_equivalent_kg numeric;
  v_entry_qty numeric;
  v_entry_lots numeric;
  v_local_entry numeric;
  v_broker_entry numeric;
  v_local_close numeric;
  v_broker_close numeric;
  v_closing_type text;
  v_full_close boolean;
  v_final_close boolean;
  v_expenses_deducted numeric;
  v_shares jsonb;
  v_details jsonb;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can record closings.';
  end if;
  if p_legs is null or jsonb_typeof(p_legs) <> 'object' then
    raise exception 'Partial closing legs must be a JSON object.';
  end if;

  select * into v_op from public.operations where id = p_operation_id for update;
  if not found then
    raise exception 'Operation not found.';
  end if;
  if v_op.status not in ('active', 'closing') then
    raise exception 'Partial closings require an active or closing operation.';
  end if;

  select coalesce(max(tranche_number), 0) + 1 into v_tranche
    from public.operation_partial_closings where operation_id = v_op.id;
  if v_tranche > 20 then
    raise exception 'Maximum of 20 partial closing tranches reached.';
  end if;

  -- Bank hedging tranches use buy/sell profit + global swap, not kg/local prices.
  if v_op.operation_type = 'bank_hedging' then
    v_lot_basis := coalesce(
      nullif(btrim(p_legs ->> 'lotBasis'), ''),
      nullif(btrim(v_op.bank_hedging_details ->> 'lotBasis'), ''),
      'oz'
    );
    if v_lot_basis not in ('oz', 'metric') then
      raise exception 'Broker lot basis must be oz or metric.';
    end if;
    v_units_per_lot := public.hedge_units_per_lot(v_op.asset_code, v_lot_basis);
    v_lot_step := public.hedge_lot_step(v_op.asset_code, v_lot_basis);
    v_price_unit := public.hedge_price_unit(v_op.asset_code, v_lot_basis);
    v_hedge_unit := split_part(v_price_unit, '/', 2);
    v_lots := coalesce((p_legs ->> 'closedBrokerLots')::numeric, 0);
    v_capital := coalesce((p_legs ->> 'capitalUsedUsd')::numeric, 0);
    v_buy_sell := (p_legs ->> 'buySellProfitUsd')::numeric;
    v_swap := coalesce((p_legs ->> 'swapUsd')::numeric, 0);
    v_commissions := round(
      coalesce((p_legs ->> 'localCommissionUsd')::numeric, 0)
      + coalesce((p_legs ->> 'brokerCommissionUsd')::numeric, 0), 2
    );
    if v_buy_sell is null or v_lots < 0 or v_capital < 0 or v_commissions < 0 then
      raise exception 'Bank hedging tranche requires buySellProfitUsd and non-negative lots, capital and commissions.';
    end if;
    if v_units_per_lot is null or v_lot_step is null or v_price_unit is null then
      raise exception 'Hedge lot sizing is defined only for XAU and XAG; operation asset is %.', v_op.asset_code;
    end if;
    if v_lots > 0 and (v_lots < v_lot_step
       or abs(v_lots / v_lot_step - round(v_lots / v_lot_step)) > 1e-6) then
      raise exception 'Broker lot size for % (% basis) must be at least % and a multiple of %.',
        v_op.asset_code, v_lot_basis, v_lot_step, v_lot_step;
    end if;
    v_equivalent_kg := public.hedge_equivalent_kg(v_op.asset_code, v_lot_basis, v_lots);
    if v_op.bank_hedging_details ? 'brokerLots' then
      select coalesce(sum((details ->> 'closedBrokerLots')::numeric), 0) into v_closed_lots
        from public.operation_partial_closings where operation_id = v_op.id;
      if v_closed_lots + v_lots > (v_op.bank_hedging_details ->> 'brokerLots')::numeric + 1e-8 then
        raise exception 'Cumulative closed broker lots exceed bank hedging lots.';
      end if;
    end if;
    v_net_after := round(v_buy_sell + v_swap - v_commissions, 2);
    v_final_close := v_op.bank_hedging_details ? 'brokerLots'
      and abs(v_closed_lots + v_lots - (v_op.bank_hedging_details ->> 'brokerLots')::numeric) < 1e-8;
    v_expenses_deducted := case when v_final_close then v_op.total_expenses_usd else 0 end;
    v_shares := public.post_operation_closing_allocations(
      v_op.id, v_tranche, round(v_net_after - v_expenses_deducted, 2), null
    );
    v_details := p_legs || jsonb_build_object(
      'physicalUnit', case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
      'priceUnit', 'USD/' || case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
      'buySellProfitUsd', v_buy_sell,
      'capitalUsedUsd', v_capital,
      'closedBrokerLots', v_lots,
      'lotBasis', v_lot_basis,
      'brokerPriceUnit', v_price_unit,
      'hedgeUnit', v_hedge_unit,
      'ozPerLot', public.oz_per_lot(v_op.asset_code),
      'unitsPerLot', v_units_per_lot,
      'hedgeUnits', v_lots * v_units_per_lot,
      'hedgeOunces', public.hedge_to_ounces(v_op.asset_code, v_lot_basis, v_lots),
      'equivalentKg', v_equivalent_kg,
      'swapUsd', v_swap,
      'swapBasis', 'global_regardless_of_position',
      'beforeCommissionsUsd', round(v_buy_sell + v_swap, 2),
      'totalCommissionsUsd', v_commissions,
      'netAfterCommissionsUsd', v_net_after,
      'expensesDeductedUsd', v_expenses_deducted,
      'investorShares', v_shares,
      'distributionPosted', true
    );
    insert into public.operation_partial_closings (
      operation_id, tranche_number, net_after_commissions_usd, note, details, created_by
    )
    values (v_op.id, v_tranche, v_net_after, p_note, v_details, auth.uid())
    returning id into v_id;

    update public.operations
      set status = 'closing',
          gross_result_usd = (select round(sum(net_after_commissions_usd), 2)
                              from public.operation_partial_closings where operation_id = v_op.id),
          net_result_usd = (select round(sum(net_after_commissions_usd), 2)
                            from public.operation_partial_closings where operation_id = v_op.id)
                           - total_expenses_usd
      where id = v_op.id;

    perform public.write_audit_log(
      'partial_closing_recorded', 'operation_partial_closings', v_id,
      format('Bank hedging tranche %s recorded (buy/sell: %s, global swap: %s, commissions: %s, net: %s USD)',
             v_tranche, v_buy_sell, v_swap, v_commissions, v_net_after)
    );
    return v_id;
  end if;

  -- Premium / Discount closing: entry prices come from the saved entry data;
  -- closing prices, closed quantity, closed lots and commissions are entered now.
  if v_op.trade_legs is null
     or (v_op.trade_legs ->> 'localEntryPriceUsdPerKg')::numeric is null
     or (v_op.trade_legs ->> 'brokerEntryPriceUsdPerOz')::numeric is null then
    raise exception 'Save the operation entry data (local entry price, broker entry price, quantity and lots) before recording a closing.';
  end if;
  v_short := coalesce((v_op.trade_legs ->> 'short')::boolean,
                      v_op.operation_type <> 'local_purchase_comex');
  v_entry_qty := coalesce((v_op.trade_legs ->> 'physicalQuantityKg')::numeric, v_op.quantity_used);
  v_entry_lots := coalesce((v_op.trade_legs ->> 'brokerLots')::numeric, 0);
  v_local_entry := (v_op.trade_legs ->> 'localEntryPriceUsdPerKg')::numeric;
  v_broker_entry := (v_op.trade_legs ->> 'brokerEntryPriceUsdPerOz')::numeric;
  v_local_close := (p_legs ->> 'localClosingPriceUsdPerKg')::numeric;
  v_broker_close := (p_legs ->> 'brokerClosePriceUsdPerOz')::numeric;
  v_full_close := coalesce((p_legs ->> 'fullClose')::boolean, false);
  v_lot_basis := coalesce(nullif(btrim(v_op.trade_legs ->> 'lotBasis'), ''), 'oz');
  if v_lot_basis not in ('oz', 'metric') then
    raise exception 'Broker lot basis must be oz or metric.';
  end if;
  v_units_per_lot := public.hedge_units_per_lot(v_op.asset_code, v_lot_basis);
  v_lot_step := public.hedge_lot_step(v_op.asset_code, v_lot_basis);
  v_price_unit := public.hedge_price_unit(v_op.asset_code, v_lot_basis);
  v_hedge_unit := split_part(v_price_unit, '/', 2);
  if v_units_per_lot is null or v_lot_step is null or v_price_unit is null then
    raise exception 'Hedge lot sizing is defined only for XAU and XAG; operation asset is %.', v_op.asset_code;
  end if;

  select coalesce(sum((details ->> 'closedQuantityKg')::numeric), 0),
         coalesce(sum((details ->> 'closedBrokerLots')::numeric), 0)
    into v_closed_qty, v_closed_lots
    from public.operation_partial_closings where operation_id = v_op.id;

  v_qty := case when p_legs ? 'closedQuantityKg'
                  then (p_legs ->> 'closedQuantityKg')::numeric
                  else round(v_entry_qty - v_closed_qty, 6) end;
  v_lots := case when p_legs ? 'closedBrokerLots'
                  then (p_legs ->> 'closedBrokerLots')::numeric
                  else round(v_entry_lots - v_closed_lots, 6) end;

  if v_qty is null or v_qty <= 0 or v_lots is null or v_lots < 0
     or v_local_close is null or v_local_close < 0
     or v_broker_close is null or v_broker_close < 0 then
    raise exception 'Closing requires a positive closed quantity and non-negative local and broker closing prices.';
  end if;
  if v_lots > 0 and (v_lots < v_lot_step
     or abs(v_lots / v_lot_step - round(v_lots / v_lot_step)) > 1e-6) then
    raise exception 'Closed broker lot size for % (% basis) must be at least % and a multiple of %.',
      v_op.asset_code, v_lot_basis, v_lot_step, v_lot_step;
  end if;
  if v_closed_qty + v_qty > v_entry_qty + 1e-8 then
    raise exception 'Cumulative closed quantity exceeds operation entry quantity.';
  end if;
  if v_closed_lots + v_lots > v_entry_lots + 1e-8 then
    raise exception 'Cumulative closed broker lots exceed operation entry lots.';
  end if;
  if v_full_close and (v_closed_qty + v_qty < v_entry_qty - 1e-8
                       or v_closed_lots + v_lots < v_entry_lots - 1e-8) then
    raise exception 'Full closing must cover the entire remaining quantity and broker lots.';
  end if;

  v_closing_type := case
    when abs(v_closed_qty + v_qty - v_entry_qty) < 1e-8
     and abs(v_closed_lots + v_lots - v_entry_lots) < 1e-8 then 'full'
    else 'partial'
  end;

  v_physical := round(
    (case when v_short then v_local_entry - v_local_close else v_local_close - v_local_entry end) * v_qty, 2
  );
  v_hedge := round(
    (case when v_short then v_broker_close - v_broker_entry else v_broker_entry - v_broker_close end)
    * (v_lots * v_units_per_lot), 2
  );
  v_commissions := round(
    coalesce((p_legs ->> 'localCommissionUsd')::numeric, 0)
    + coalesce((p_legs ->> 'brokerCommissionUsd')::numeric, 0), 2
  );
  v_net_after := round(v_physical + v_hedge - v_commissions, 2);

  -- Divide and post this closing's P&L to the investors immediately.
  -- Operation extra expenses are deducted once on the final closing.
  v_final_close := v_closing_type = 'full';
  v_expenses_deducted := case when v_final_close then v_op.total_expenses_usd else 0 end;
  v_shares := public.post_operation_closing_allocations(
    v_op.id, v_tranche, round(v_net_after - v_expenses_deducted, 2), null
  );

  v_equivalent_kg := public.hedge_equivalent_kg(v_op.asset_code, v_lot_basis, v_lots);
  v_details := p_legs || jsonb_build_object(
    'strategy', case when v_short then 'premium' else 'discount' end,
    'closingType', v_closing_type,
    'effectiveHedgeDirection', case when v_short then 'long' else 'short' end,
    'entryPhase', false,
    'lotBasis', v_lot_basis,
    'brokerPriceUnit', v_price_unit,
    'hedgeUnit', v_hedge_unit,
    'physicalUnit', case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
    'priceUnit', 'USD/' || case when v_op.asset_code = 'XAU' then 'g' else 'kg' end,
    'physicalQuantityKg', v_entry_qty,
    'localEntryPriceUsdPerKg', v_local_entry,
    'brokerEntryPriceUsdPerOz', v_broker_entry,
    'brokerEntryPrice', v_broker_entry,
    'brokerLots', v_entry_lots,
    'totalOperationSaleUsd', round(v_entry_qty * v_local_entry, 2),
    'closedEntrySaleUsd', round(v_qty * v_local_entry, 2),
    'closedLocalSettlementUsd', round(v_qty * v_local_close, 2),
    'brokerPriceDiffUsdPerOz', round(
      case when v_short then v_broker_close - v_broker_entry else v_broker_entry - v_broker_close end, 4
    ),
    'brokerPriceDiffUsdPerUnit', round(
      case when v_short then v_broker_close - v_broker_entry else v_broker_entry - v_broker_close end, 4
    ),
    'closedQuantityKg', v_qty,
    'closedBrokerLots', v_lots,
    'localClosingPriceUsdPerKg', v_local_close,
    'brokerClosePriceUsdPerOz', v_broker_close,
    'brokerClosePrice', v_broker_close,
    'ozPerLot', public.oz_per_lot(v_op.asset_code),
    'unitsPerLot', v_units_per_lot,
    'physicalResultUsd', v_physical,
    'hedgeResultUsd', v_hedge,
    'beforeCommissionsUsd', round(v_physical + v_hedge, 2),
    'totalCommissionsUsd', v_commissions,
    'netAfterCommissionsUsd', v_net_after,
    'expensesDeductedUsd', v_expenses_deducted,
    'investorShares', v_shares,
    'distributionPosted', true,
    'hedgeUnits', v_lots * v_units_per_lot,
    'hedgeOunces', public.hedge_to_ounces(v_op.asset_code, v_lot_basis, v_lots),
    'equivalentKg', v_equivalent_kg
  );

  insert into public.operation_partial_closings (
    operation_id, tranche_number, net_after_commissions_usd, note, details, created_by
  )
  values (v_op.id, v_tranche, v_net_after, p_note, v_details, auth.uid())
  returning id into v_id;

  update public.operations
    set status = 'closing',
        gross_result_usd = (select round(sum(net_after_commissions_usd), 2)
                            from public.operation_partial_closings where operation_id = v_op.id),
        net_result_usd = (select round(sum(net_after_commissions_usd), 2)
                          from public.operation_partial_closings where operation_id = v_op.id)
                         - total_expenses_usd
    where id = v_op.id;

  perform public.write_audit_log(
    'partial_closing_recorded', 'operation_partial_closings', v_id,
    format('%s closing tranche %s recorded (physical: %s, hedge: %s, commissions: %s, net: %s USD)',
           initcap(v_closing_type), v_tranche, v_physical, v_hedge, v_commissions, v_net_after)
  );
  return v_id;
end;
$$;

-- Save the USD price rates for one day (one rate per asset unit: USD/kg for XAG,
-- USD/g for XAU, 1 for USD, USD/IQD for IQD). Blank/zero removes that day's rate.
create or replace function public.save_daily_price_rates(
  p_rate_date date,
  p_rates jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_raw text;
  v_price numeric;
  v_saved integer := 0;
  v_details jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only administrators can save daily price rates.';
  end if;
  if p_rate_date is null or p_rates is null or jsonb_typeof(p_rates) <> 'object' then
    raise exception 'A rate date and rates object are required.';
  end if;

  for v_key, v_raw in select key, value from jsonb_each_text(p_rates) loop
    if not exists (select 1 from public.assets where code = v_key) then
      continue;
    end if;
    v_raw := nullif(btrim(coalesce(v_raw, '')), '');
    if v_raw is null then
      delete from public.daily_price_rates
       where rate_date = p_rate_date and asset_code = v_key;
    else
      if v_raw !~ '^[0-9]+(\.[0-9]+)?$' then
        raise exception 'Invalid price rate for %.', v_key;
      end if;
      v_price := v_raw::numeric;
      if v_price <= 0 or v_price > 1000000000000 then
        raise exception 'Price rate for % must be greater than zero.', v_key;
      end if;
      insert into public.daily_price_rates (rate_date, asset_code, price_usd, created_by)
      values (p_rate_date, v_key, v_price, auth.uid())
      on conflict (rate_date, asset_code) do update
        set price_usd = excluded.price_usd,
            created_by = excluded.created_by,
            updated_at = now();
      v_saved := v_saved + 1;
      v_details := v_details || jsonb_build_object(v_key, v_price);
    end if;
  end loop;

  perform public.write_audit_log(
    'daily_price_rates_saved', 'daily_price_rates', null,
    format('Saved %s daily USD price rate(s) for %s.', v_saved, p_rate_date),
    p_rate_date::text, v_details
  );
  return v_saved;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Execute privileges (default PUBLIC revoked; explicit grants)
-- ---------------------------------------------------------------------------

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;
revoke all on function public.is_active_investor() from public;
grant execute on function public.is_active_investor() to anon, authenticated, service_role;

revoke all on function public.oz_per_lot(text) from public, anon;
grant execute on function public.oz_per_lot(text) to authenticated, service_role;

revoke all on function public.lot_step(text) from public, anon;
grant execute on function public.lot_step(text) to authenticated, service_role;

revoke all on function public.hedge_lot_step(text, text) from public, anon;
grant execute on function public.hedge_lot_step(text, text) to authenticated, service_role;

revoke all on function public.hedge_units_per_lot(text, text) from public, anon;
grant execute on function public.hedge_units_per_lot(text, text) to authenticated, service_role;

revoke all on function public.hedge_price_unit(text, text) from public, anon;
grant execute on function public.hedge_price_unit(text, text) to authenticated, service_role;

revoke all on function public.hedge_equivalent_kg(text, text, numeric) from public, anon;
grant execute on function public.hedge_equivalent_kg(text, text, numeric) to authenticated, service_role;

revoke all on function public.hedge_to_ounces(text, text, numeric) from public, anon;
grant execute on function public.hedge_to_ounces(text, text, numeric) to authenticated, service_role;

-- Audit writes happen inside the SECURITY DEFINER RPCs below; clients cannot forge logs.
revoke all on function public.write_audit_log(text, text, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.write_audit_log(text, text, uuid, text, text, jsonb) to service_role;

revoke all on function public.submit_withdrawal_request(text, numeric, text, text) from public, anon;
grant execute on function public.submit_withdrawal_request(text, numeric, text, text) to authenticated, service_role;

revoke all on function public.review_withdrawal_request(uuid, text, text, text) from public, anon;
grant execute on function public.review_withdrawal_request(uuid, text, text, text) to authenticated, service_role;

revoke all on function public.approve_deposit_request(uuid, text) from public, anon;
grant execute on function public.approve_deposit_request(uuid, text) to authenticated, service_role;

revoke all on function public.reject_deposit_request(uuid, text) from public, anon;
grant execute on function public.reject_deposit_request(uuid, text) to authenticated, service_role;

revoke all on function public.record_investor_deposit(uuid, text, numeric, text) from public, anon;
grant execute on function public.record_investor_deposit(uuid, text, numeric, text) to authenticated, service_role;

revoke all on function public.adjust_investor_capital(uuid, text, numeric, text, text) from public, anon;
grant execute on function public.adjust_investor_capital(uuid, text, numeric, text, text) to authenticated, service_role;

revoke all on function public.record_fund_receipt(text, numeric, text, text) from public, anon;
grant execute on function public.record_fund_receipt(text, numeric, text, text) to authenticated, service_role;

revoke all on function public.record_fund_payment(text, numeric, text, text, text, uuid) from public, anon;
grant execute on function public.record_fund_payment(text, numeric, text, text, text, uuid) to authenticated, service_role;

revoke all on function public.create_and_record_operation(text, text, text, numeric, numeric, numeric, numeric, text, text) from public, anon;
grant execute on function public.create_and_record_operation(text, text, text, numeric, numeric, numeric, numeric, text, text) to authenticated, service_role;

revoke all on function public.start_operation(uuid) from public, anon;
grant execute on function public.start_operation(uuid) to authenticated, service_role;

revoke all on function public.close_operation(uuid, numeric) from public, anon;
grant execute on function public.close_operation(uuid, numeric) to authenticated, service_role;

revoke all on function public.approve_operation_profits(uuid) from public, anon;
grant execute on function public.approve_operation_profits(uuid) to authenticated, service_role;

revoke all on function public.cancel_own_withdrawal_request(uuid) from public, anon;
grant execute on function public.cancel_own_withdrawal_request(uuid) to authenticated, service_role;

revoke all on function public.add_operation_expense(uuid, text, text, numeric, numeric) from public, anon;
grant execute on function public.add_operation_expense(uuid, text, text, numeric, numeric) to authenticated, service_role;

revoke all on function public.save_operation_trade_legs(uuid, jsonb) from public, anon;
grant execute on function public.save_operation_trade_legs(uuid, jsonb) to authenticated, service_role;

revoke all on function public.save_operation_jewelry_details(uuid, jsonb) from public, anon;
grant execute on function public.save_operation_jewelry_details(uuid, jsonb) to authenticated, service_role;

revoke all on function public.save_operation_bank_hedging_details(uuid, jsonb) from public, anon;
grant execute on function public.save_operation_bank_hedging_details(uuid, jsonb) to authenticated, service_role;

revoke all on function public.record_operation_partial_closing(uuid, jsonb, text) from public, anon;
grant execute on function public.record_operation_partial_closing(uuid, jsonb, text) to authenticated, service_role;

revoke all on function public.post_operation_closing_allocations(uuid, integer, numeric, text) from public, anon, authenticated;
grant execute on function public.post_operation_closing_allocations(uuid, integer, numeric, text) to service_role;

revoke all on function public.save_daily_price_rates(date, jsonb) from public, anon;
grant execute on function public.save_daily_price_rates(date, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
