begin;

create table if not exists public.expense_ai_rate_limits (
    user_id uuid primary key references auth.users(id) on delete cascade,
    window_started_at timestamptz not null default clock_timestamp(),
    request_count integer not null default 0 check (request_count >= 0),
    updated_at timestamptz not null default clock_timestamp()
);

alter table public.expense_ai_rate_limits enable row level security;
revoke all on table public.expense_ai_rate_limits from anon, authenticated;

create or replace function public.expense_ai_take_rate_limit(
    p_limit integer default 6,
    p_window_seconds integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user_id uuid := auth.uid();
    v_now timestamptz := clock_timestamp();
    v_window_started_at timestamptz;
    v_request_count integer;
    v_retry_after integer;
begin
    if v_user_id is null then
        raise exception 'Authentication required'
            using errcode = '42501';
    end if;

    if p_limit < 1 or p_limit > 60
        or p_window_seconds < 10 or p_window_seconds > 3600 then
        raise exception 'Invalid rate limit configuration'
            using errcode = '22023';
    end if;

    insert into public.expense_ai_rate_limits as current_limit (
        user_id,
        window_started_at,
        request_count,
        updated_at
    )
    values (v_user_id, v_now, 1, v_now)
    on conflict (user_id) do update
    set
        window_started_at = case
            when current_limit.window_started_at
                + make_interval(secs => p_window_seconds) <= v_now
                then v_now
            else current_limit.window_started_at
        end,
        request_count = case
            when current_limit.window_started_at
                + make_interval(secs => p_window_seconds) <= v_now
                then 1
            else current_limit.request_count + 1
        end,
        updated_at = v_now
    returning window_started_at, request_count
    into v_window_started_at, v_request_count;

    if v_request_count <= p_limit then
        v_retry_after := 0;
    else
        v_retry_after := greatest(
            1,
            ceil(
                extract(
                    epoch from (
                        v_window_started_at
                        + make_interval(secs => p_window_seconds)
                        - v_now
                    )
                )
            )::integer
        );
    end if;

    return jsonb_build_object(
        'allowed', v_request_count <= p_limit,
        'limit', p_limit,
        'remaining', greatest(0, p_limit - v_request_count),
        'retry_after_seconds', v_retry_after
    );
end;
$$;

revoke all on function public.expense_ai_take_rate_limit(integer, integer)
    from public, anon;
grant execute on function public.expense_ai_take_rate_limit(integer, integer)
    to authenticated;

commit;
