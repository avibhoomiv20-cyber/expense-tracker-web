-- ExpenseTracker sync v3: atomic, idempotent and conflict-safe batch writes.
-- Apply after 20260729_expense_sync_v1.sql,
-- 20260729_expense_sync_v1_1_fix_trigger_keys.sql and
-- 20260729_expense_sync_v2_pull.sql.

begin;

create table if not exists public.expense_sync_batches (
    user_id uuid not null,
    batch_id uuid not null,
    request_hash text not null,
    response jsonb not null,
    created_at timestamptz not null default now(),
    primary key (user_id, batch_id)
);

alter table public.expense_sync_batches enable row level security;

create or replace function public.expense_apply_sync_batch(
    p_batch_id uuid,
    p_operations jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
    caller_id uuid := auth.uid();
    request_hash_value text := md5(coalesce(p_operations, '[]'::jsonb)::text);
    cached public.expense_sync_batches%rowtype;
    operation jsonb;
    row_data jsonb;
    entity_name text;
    action_name text;
    record_key_value text;
    base_revision_value bigint;
    actual_revision_value bigint;
    conflicts jsonb := '[]'::jsonb;
    response_value jsonb;
    high_water_value bigint;
    operation_count integer;
begin
    if caller_id is null then
        raise exception 'Authentication required.';
    end if;
    if p_batch_id is null then
        raise exception 'batch_id is required.';
    end if;
    if jsonb_typeof(coalesce(p_operations, '[]'::jsonb)) <> 'array' then
        raise exception 'operations must be a JSON array.';
    end if;

    operation_count := jsonb_array_length(coalesce(p_operations, '[]'::jsonb));
    if operation_count > 500 then
        raise exception 'A sync batch cannot contain more than 500 operations.';
    end if;

    select * into cached
    from public.expense_sync_batches
    where user_id = caller_id and batch_id = p_batch_id;

    if found then
        if cached.request_hash <> request_hash_value then
            raise exception 'batch_id was already used with different operations.';
        end if;
        return cached.response;
    end if;

    if exists (
        select 1
        from (
            select item ->> 'entity' as entity, item ->> 'key' as record_key, count(*) as item_count
            from jsonb_array_elements(coalesce(p_operations, '[]'::jsonb)) item
            group by item ->> 'entity', item ->> 'key'
        ) duplicates
        where duplicates.item_count > 1
    ) then
        raise exception 'A batch cannot contain duplicate operations for the same record.';
    end if;

    -- Validate every base revision before making any record change.
    for operation in select value from jsonb_array_elements(coalesce(p_operations, '[]'::jsonb))
    loop
        entity_name := operation ->> 'entity';
        action_name := operation ->> 'action';
        record_key_value := operation ->> 'key';
        base_revision_value := coalesce((operation ->> 'base_revision')::bigint, 0);
        row_data := operation -> 'row';

        if entity_name not in ('category', 'expense', 'income', 'monthly_plan')
           or action_name not in ('upsert', 'delete')
           or coalesce(record_key_value, '') = '' then
            raise exception 'Invalid sync operation: %', operation;
        end if;
        if action_name = 'upsert' and (row_data is null or row_data = 'null'::jsonb) then
            raise exception 'Upsert operation requires row data.';
        end if;

        actual_revision_value := null;
        if entity_name = 'category' then
            select revision into actual_revision_value
            from public.expense_categories
            where user_id = caller_id and id = record_key_value::uuid;
        elsif entity_name = 'expense' then
            select revision into actual_revision_value
            from public.expenses
            where user_id = caller_id and id = record_key_value::uuid;
        elsif entity_name = 'income' then
            select revision into actual_revision_value
            from public.income_entries
            where user_id = caller_id and id = record_key_value::uuid;
        else
            select revision into actual_revision_value
            from public.monthly_budget_settings
            where user_id = caller_id
              and year = (row_data ->> 'year')::integer
              and month = (row_data ->> 'month')::integer;
        end if;

        if actual_revision_value is null then
            select revision into actual_revision_value
            from public.expense_sync_tombstones
            where user_id = caller_id
              and entity_type = entity_name
              and record_key = record_key_value;
        end if;
        actual_revision_value := coalesce(actual_revision_value, 0);

        if actual_revision_value <> base_revision_value then
            conflicts := conflicts || jsonb_build_array(jsonb_build_object(
                'entity', entity_name,
                'key', record_key_value,
                'expected_revision', base_revision_value,
                'actual_revision', actual_revision_value
            ));
        end if;
    end loop;

    if jsonb_array_length(conflicts) > 0 then
        select coalesce(current_revision, 1) into high_water_value
        from public.expense_sync_state where user_id = caller_id;
        response_value := jsonb_build_object(
            'status', 'conflict',
            'batch_id', p_batch_id,
            'high_water', coalesce(high_water_value, 1),
            'conflicts', conflicts
        );
        insert into public.expense_sync_batches (user_id, batch_id, request_hash, response)
        values (caller_id, p_batch_id, request_hash_value, response_value);
        return response_value;
    end if;

    -- Child deletes run before category deletes to satisfy foreign keys.
    for operation in
        select value from jsonb_array_elements(coalesce(p_operations, '[]'::jsonb))
        where value ->> 'action' = 'delete'
        order by case value ->> 'entity'
            when 'expense' then 1 when 'income' then 2
            when 'monthly_plan' then 3 else 4 end
    loop
        entity_name := operation ->> 'entity';
        record_key_value := operation ->> 'key';
        row_data := operation -> 'row';
        if entity_name = 'category' then
            delete from public.expense_categories where user_id = caller_id and id = record_key_value::uuid;
        elsif entity_name = 'expense' then
            delete from public.expenses where user_id = caller_id and id = record_key_value::uuid;
        elsif entity_name = 'income' then
            delete from public.income_entries where user_id = caller_id and id = record_key_value::uuid;
        else
            delete from public.monthly_budget_settings
            where user_id = caller_id
              and year = (row_data ->> 'year')::integer
              and month = (row_data ->> 'month')::integer;
        end if;
    end loop;

    -- Parent categories are written before expenses.
    for operation in
        select value from jsonb_array_elements(coalesce(p_operations, '[]'::jsonb))
        where value ->> 'action' = 'upsert'
        order by case value ->> 'entity'
            when 'category' then 1 when 'expense' then 2
            when 'income' then 3 else 4 end
    loop
        entity_name := operation ->> 'entity';
        record_key_value := operation ->> 'key';
        row_data := operation -> 'row';

        if entity_name = 'category' then
            insert into public.expense_categories
                (id, user_id, name, type, monthly_budget_cents, budget_versions, sort_order, is_default, updated_at)
            values
                (record_key_value::uuid, caller_id, row_data ->> 'name', row_data ->> 'type',
                 (row_data ->> 'monthly_budget_cents')::bigint,
                 coalesce(row_data -> 'budget_versions', '[]'::jsonb),
                 (row_data ->> 'sort_order')::integer,
                 coalesce((row_data ->> 'is_default')::boolean, false),
                 coalesce((row_data ->> 'updated_at')::timestamptz, now()))
            on conflict (id) do update set
                name = excluded.name, type = excluded.type,
                monthly_budget_cents = excluded.monthly_budget_cents,
                budget_versions = case
                    when row_data ? 'budget_versions' then excluded.budget_versions
                    else public.expense_categories.budget_versions
                end,
                sort_order = excluded.sort_order, is_default = excluded.is_default,
                updated_at = excluded.updated_at
            where expense_categories.user_id = caller_id;
        elsif entity_name = 'expense' then
            insert into public.expenses
                (id, user_id, category_id, category_name, expense_type, title,
                 amount_cents, spent_on, notes, updated_at)
            values
                (record_key_value::uuid, caller_id,
                 nullif(row_data ->> 'category_id', '')::uuid,
                 row_data ->> 'category_name', row_data ->> 'expense_type',
                 row_data ->> 'title', (row_data ->> 'amount_cents')::bigint,
                 (row_data ->> 'spent_on')::date, row_data ->> 'notes',
                 coalesce((row_data ->> 'updated_at')::timestamptz, now()))
            on conflict (id) do update set
                category_id = excluded.category_id, category_name = excluded.category_name,
                expense_type = excluded.expense_type, title = excluded.title,
                amount_cents = excluded.amount_cents, spent_on = excluded.spent_on,
                notes = excluded.notes, updated_at = excluded.updated_at
            where expenses.user_id = caller_id;
        elsif entity_name = 'income' then
            insert into public.income_entries
                (id, user_id, source, amount_cents, received_on, notes, updated_at)
            values
                (record_key_value::uuid, caller_id, row_data ->> 'source',
                 (row_data ->> 'amount_cents')::bigint,
                 (row_data ->> 'received_on')::date, row_data ->> 'notes',
                 coalesce((row_data ->> 'updated_at')::timestamptz, now()))
            on conflict (id) do update set
                source = excluded.source, amount_cents = excluded.amount_cents,
                received_on = excluded.received_on, notes = excluded.notes,
                updated_at = excluded.updated_at
            where income_entries.user_id = caller_id;
        else
            insert into public.monthly_budget_settings
                (user_id, year, month, planned_income_cents, updated_at)
            values
                (caller_id, (row_data ->> 'year')::integer,
                 (row_data ->> 'month')::integer,
                 (row_data ->> 'planned_income_cents')::bigint,
                 coalesce((row_data ->> 'updated_at')::timestamptz, now()))
            on conflict (user_id, year, month) do update set
                planned_income_cents = excluded.planned_income_cents,
                updated_at = excluded.updated_at;
        end if;
    end loop;

    insert into public.expense_sync_state (user_id, current_revision)
    values (caller_id, 1) on conflict (user_id) do nothing;
    select current_revision into high_water_value
    from public.expense_sync_state where user_id = caller_id;

    response_value := jsonb_build_object(
        'status', 'applied',
        'batch_id', p_batch_id,
        'high_water', high_water_value,
        'conflicts', '[]'::jsonb
    );
    insert into public.expense_sync_batches (user_id, batch_id, request_hash, response)
    values (caller_id, p_batch_id, request_hash_value, response_value);
    return response_value;
end;
$$;

revoke all on function public.expense_apply_sync_batch(uuid, jsonb) from public;
grant execute on function public.expense_apply_sync_batch(uuid, jsonb) to authenticated;

commit;
