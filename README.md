# ExpenseTracker Web

Browser version of the Mac Expense Tracker app.

## Run Locally

From this folder:

```sh
python3 -m http.server 5173
```

Open:

```text
http://localhost:5173
```

## Supabase

The app uses the same Supabase project as the Mac app:

- Auth: email/password
- Tables: `expense_categories`, `expenses`, `income_entries`, `monthly_budget_settings`
- Row Level Security: each user sees only their own data

## Hosting

This is a static app. You can host the folder on any static hosting provider.

When hosted, update Supabase:

1. Supabase project
2. Authentication
3. URL Configuration
4. Set Site URL to your hosted URL
5. Add the hosted URL to Redirect URLs

