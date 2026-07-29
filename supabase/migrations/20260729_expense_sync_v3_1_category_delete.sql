-- ExpenseTracker sync v3.1: preserve expenses when a category is deleted.
-- This migration is additive and does not rewrite existing records.

begin;

create or replace function private.expense_uncategorize_linked_expenses()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
    update public.expenses
    set category_id = null,
        category_name = 'Uncategorized',
        updated_at = now()
    where user_id = old.user_id
      and category_id = old.id;

    return old;
end;
$$;

drop trigger if exists expense_categories_uncategorize_linked_expenses
    on public.expense_categories;
create trigger expense_categories_uncategorize_linked_expenses
before delete on public.expense_categories
for each row execute function private.expense_uncategorize_linked_expenses();

commit;
