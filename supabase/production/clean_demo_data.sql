-- DMEX production cleanup: removes all demo/test data from the live Supabase project.
-- Keeps: public.assets (4 rows) and the admin profile/account (kurdishlight@hotmail.com).
-- Run in Supabase SQL Editor as postgres (requires table owner to toggle triggers).
-- Append-only triggers are disabled only inside this transaction and re-enabled before COMMIT.

begin;

-- Guard: refuse to run if the admin account is missing.
do $$
begin
  if not exists (
    select 1 from public.profiles
    where email = 'kurdishlight@hotmail.com' and role = 'admin' and is_active
  ) then
    raise exception 'Expected active admin profile not found; cleanup aborted.';
  end if;
end $$;

alter table public.investor_asset_ledger disable trigger investor_asset_ledger_immutable;
alter table public.fund_asset_ledger disable trigger fund_asset_ledger_immutable;
alter table public.operation_balance_snapshots disable trigger operation_balance_snapshots_immutable;
alter table public.operation_expenses disable trigger operation_expenses_immutable;
alter table public.operation_partial_closings disable trigger operation_partial_closings_immutable;
alter table public.operation_closing_allocations disable trigger operation_closing_allocations_immutable;
alter table public.profit_allocations disable trigger allocation_no_delete;
alter table public.audit_logs disable trigger audit_logs_immutable;

delete from public.operation_closing_allocations;
delete from public.profit_allocations;
delete from public.operation_partial_closings;
delete from public.operation_expenses;
delete from public.operation_balance_snapshots;
delete from public.deposit_requests;
delete from public.withdrawal_requests;
delete from public.investor_asset_ledger;
delete from public.fund_asset_ledger;
delete from public.operations;
delete from public.audit_logs;
delete from public.daily_price_rates;
delete from public.invitations;

delete from auth.users where email = 'test.investor.dmex@example.com';
delete from public.profiles where email = 'test.investor.dmex@example.com';

-- Start operation numbering from #1 for production.
select setval(pg_get_serial_sequence('public.operations', 'operation_number'), 1, false);

alter table public.investor_asset_ledger enable trigger investor_asset_ledger_immutable;
alter table public.fund_asset_ledger enable trigger fund_asset_ledger_immutable;
alter table public.operation_balance_snapshots enable trigger operation_balance_snapshots_immutable;
alter table public.operation_expenses enable trigger operation_expenses_immutable;
alter table public.operation_partial_closings enable trigger operation_partial_closings_immutable;
alter table public.operation_closing_allocations enable trigger operation_closing_allocations_immutable;
alter table public.profit_allocations enable trigger allocation_no_delete;
alter table public.audit_logs enable trigger audit_logs_immutable;

commit;

-- Verify: only 4 assets and 1 admin profile should remain.
select 'assets' as table_name, count(*) from public.assets
union all select 'profiles', count(*) from public.profiles
union all select 'operations', count(*) from public.operations
union all select 'ledger', count(*) from public.investor_asset_ledger
union all select 'audit_logs', count(*) from public.audit_logs
union all select 'daily_price_rates', count(*) from public.daily_price_rates;
