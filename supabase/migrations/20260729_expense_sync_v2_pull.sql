-- V3 staged rollout, step 1: consistent revision-based delta pull.
-- Apply only after sync v1 and v1.1 are installed.

create or replace function public.expense_pull_sync(after_revision bigint default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare high_water bigint;
begin
    if auth.uid() is null then raise exception 'Authentication required.'; end if;
    insert into public.expense_sync_state (user_id, current_revision)
    values (auth.uid(), 1) on conflict (user_id) do nothing;
    select current_revision into high_water from public.expense_sync_state
    where user_id = auth.uid() for share;
    return jsonb_build_object(
        'high_water', high_water,
        'categories', coalesce((select jsonb_agg(to_jsonb(row) order by row.revision, row.id) from public.expense_categories row where row.user_id = auth.uid() and row.revision > greatest(after_revision, 0) and row.revision <= high_water), '[]'::jsonb),
        'expenses', coalesce((select jsonb_agg(to_jsonb(row) order by row.revision, row.id) from public.expenses row where row.user_id = auth.uid() and row.revision > greatest(after_revision, 0) and row.revision <= high_water), '[]'::jsonb),
        'incomes', coalesce((select jsonb_agg(to_jsonb(row) order by row.revision, row.id) from public.income_entries row where row.user_id = auth.uid() and row.revision > greatest(after_revision, 0) and row.revision <= high_water), '[]'::jsonb),
        'plans', coalesce((select jsonb_agg(to_jsonb(row) order by row.revision, row.year, row.month) from public.monthly_budget_settings row where row.user_id = auth.uid() and row.revision > greatest(after_revision, 0) and row.revision <= high_water), '[]'::jsonb),
        'tombstones', coalesce((select jsonb_agg(jsonb_build_object('entity', entity_type, 'key', record_key, 'revision', revision, 'deleted_at', deleted_at) order by revision) from public.expense_sync_tombstones where user_id = auth.uid() and revision > greatest(after_revision, 0) and revision <= high_water), '[]'::jsonb)
    );
end;
$$;
