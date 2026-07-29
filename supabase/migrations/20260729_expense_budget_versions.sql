-- Effective-dated category budgets without monthly row generation.
-- One JSON version is stored only when a category budget changes.

begin;

alter table public.expense_categories
add column if not exists budget_versions jsonb not null default '[]'::jsonb;

update public.expense_categories
set budget_versions = jsonb_build_array(
    jsonb_build_object(
        'effective_from', '1900-01-01',
        'budget_cents', monthly_budget_cents
    )
)
where budget_versions = '[]'::jsonb;

alter table public.expense_categories
drop constraint if exists expense_categories_budget_versions_array;

alter table public.expense_categories
add constraint expense_categories_budget_versions_array
check (jsonb_typeof(budget_versions) = 'array');

create or replace function private.expense_capture_legacy_budget_change()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare effective_month text := to_char(date_trunc('month', current_date), 'YYYY-MM-DD');
begin
    if tg_op = 'INSERT' and new.budget_versions = '[]'::jsonb then
        new.budget_versions := jsonb_build_array(jsonb_build_object(
            'effective_from', '1900-01-01',
            'budget_cents', new.monthly_budget_cents
        ));
    elsif tg_op = 'UPDATE'
      and new.monthly_budget_cents is distinct from old.monthly_budget_cents
      and new.budget_versions = old.budget_versions then
        new.budget_versions := coalesce((
            select jsonb_agg(version)
            from jsonb_array_elements(old.budget_versions) version
            where version ->> 'effective_from' <> effective_month
        ), '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'effective_from', effective_month,
            'budget_cents', new.monthly_budget_cents
        ));
    end if;
    return new;
end;
$$;

drop trigger if exists expense_categories_capture_legacy_budget_change
on public.expense_categories;
create trigger expense_categories_capture_legacy_budget_change
before insert or update on public.expense_categories
for each row execute function private.expense_capture_legacy_budget_change();

commit;
