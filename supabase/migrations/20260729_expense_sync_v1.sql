-- ExpenseTracker sync v1: additive revision and deletion history.
--
-- This migration does not delete or rewrite existing tracker records. It only
-- adds revision metadata and tombstones for future client sync adoption.
-- Do not apply it until a full JSON backup has been verified.

begin;

alter table public.expense_categories add column if not exists revision bigint not null default 1;
alter table public.expenses add column if not exists revision bigint not null default 1;
alter table public.income_entries add column if not exists revision bigint not null default 1;
alter table public.monthly_budget_settings add column if not exists revision bigint not null default 1;

create table if not exists public.expense_sync_state (
    user_id uuid primary key,
    current_revision bigint not null default 1 check (current_revision >= 1),
    updated_at timestamptz not null default now()
);

insert into public.expense_sync_state (user_id, current_revision)
select distinct user_id, 1 from public.expense_categories
union
select distinct user_id, 1 from public.expenses
union
select distinct user_id, 1 from public.income_entries
union
select distinct user_id, 1 from public.monthly_budget_settings
on conflict (user_id) do nothing;

create table if not exists public.expense_sync_tombstones (
    user_id uuid not null,
    entity_type text not null check (entity_type in ('category', 'expense', 'income', 'monthly_plan')),
    record_key text not null,
    revision bigint not null check (revision >= 1),
    deleted_at timestamptz not null default now(),
    primary key (user_id, entity_type, record_key)
);
create index if not exists expense_sync_tombstones_user_revision_idx
    on public.expense_sync_tombstones (user_id, revision);

-- Clients do not read these tables directly. Future RPC functions will expose
-- only the authenticated user's deltas, while RLS keeps metadata private.
alter table public.expense_sync_state enable row level security;
alter table public.expense_sync_tombstones enable row level security;

create schema if not exists private;

create or replace function private.expense_next_revision(target_user_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public, private
as $$
declare next_revision bigint;
begin
    insert into public.expense_sync_state (user_id, current_revision, updated_at)
    values (target_user_id, 1, now())
    on conflict (user_id) do update
    set current_revision = public.expense_sync_state.current_revision + 1,
        updated_at = now()
    returning current_revision into next_revision;
    return next_revision;
end;
$$;

create or replace function private.expense_assign_revision()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare live_record_key text;
begin
    new.revision := private.expense_next_revision(new.user_id);
    live_record_key := case
        when tg_argv[0] = 'monthly_plan' then new.user_id::text || ':' || new.year::text || '-' || lpad(new.month::text, 2, '0')
        else new.id::text
    end;
    delete from public.expense_sync_tombstones
    where user_id = new.user_id and entity_type = tg_argv[0] and record_key = live_record_key;
    return new;
end;
$$;

create or replace function private.expense_record_tombstone()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare next_revision bigint;
declare deleted_key text;
begin
    next_revision := private.expense_next_revision(old.user_id);
    deleted_key := case
        when tg_argv[0] = 'monthly_plan' then old.user_id::text || ':' || old.year::text || '-' || lpad(old.month::text, 2, '0')
        else old.id::text
    end;
    insert into public.expense_sync_tombstones (user_id, entity_type, record_key, revision, deleted_at)
    values (old.user_id, tg_argv[0], deleted_key, next_revision, now())
    on conflict (user_id, entity_type, record_key) do update
    set revision = excluded.revision, deleted_at = excluded.deleted_at;
    return old;
end;
$$;

drop trigger if exists expense_categories_assign_revision on public.expense_categories;
create trigger expense_categories_assign_revision before insert or update on public.expense_categories
for each row execute function private.expense_assign_revision('category');
drop trigger if exists expenses_assign_revision on public.expenses;
create trigger expenses_assign_revision before insert or update on public.expenses
for each row execute function private.expense_assign_revision('expense');
drop trigger if exists income_entries_assign_revision on public.income_entries;
create trigger income_entries_assign_revision before insert or update on public.income_entries
for each row execute function private.expense_assign_revision('income');
drop trigger if exists monthly_budget_settings_assign_revision on public.monthly_budget_settings;
create trigger monthly_budget_settings_assign_revision before insert or update on public.monthly_budget_settings
for each row execute function private.expense_assign_revision('monthly_plan');

drop trigger if exists expense_categories_record_tombstone on public.expense_categories;
create trigger expense_categories_record_tombstone after delete on public.expense_categories
for each row execute function private.expense_record_tombstone('category');
drop trigger if exists expenses_record_tombstone on public.expenses;
create trigger expenses_record_tombstone after delete on public.expenses
for each row execute function private.expense_record_tombstone('expense');
drop trigger if exists income_entries_record_tombstone on public.income_entries;
create trigger income_entries_record_tombstone after delete on public.income_entries
for each row execute function private.expense_record_tombstone('income');
drop trigger if exists monthly_budget_settings_record_tombstone on public.monthly_budget_settings;
create trigger monthly_budget_settings_record_tombstone after delete on public.monthly_budget_settings
for each row execute function private.expense_record_tombstone('monthly_plan');

commit;
