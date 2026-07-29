-- Corrects v1 generic trigger key handling. Run after
-- 20260729_expense_sync_v1.sql. No data is changed.

begin;

create or replace function private.expense_assign_revision()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare live_record_key text;
declare row_json jsonb;
begin
    new.revision := private.expense_next_revision(new.user_id);
    row_json := to_jsonb(new);
    live_record_key := case
        when tg_argv[0] = 'monthly_plan' then
            (row_json ->> 'user_id') || ':' || (row_json ->> 'year') || '-' || lpad(row_json ->> 'month', 2, '0')
        else row_json ->> 'id'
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
declare row_json jsonb;
begin
    next_revision := private.expense_next_revision(old.user_id);
    row_json := to_jsonb(old);
    deleted_key := case
        when tg_argv[0] = 'monthly_plan' then
            (row_json ->> 'user_id') || ':' || (row_json ->> 'year') || '-' || lpad(row_json ->> 'month', 2, '0')
        else row_json ->> 'id'
    end;
    insert into public.expense_sync_tombstones (user_id, entity_type, record_key, revision, deleted_at)
    values (old.user_id, tg_argv[0], deleted_key, next_revision, now())
    on conflict (user_id, entity_type, record_key) do update
    set revision = excluded.revision, deleted_at = excluded.deleted_at;
    return old;
end;
$$;

commit;
