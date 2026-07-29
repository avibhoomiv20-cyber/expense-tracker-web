# ExpenseTracker Supabase additions

`functions/expense-ai-chat` is a read-only, opt-in assistant. It queries only
the authenticated user's rows through RLS and sends Gemini anonymous monthly
aggregates by budget type; it never sends categories, descriptions, notes, or
email addresses.

Apply `migrations/20260729_expense_ai_rate_limit.sql` before deploying the
function. It provides an atomic, per-user database rate limit that survives
function restarts and concurrent Edge instances.

Before deployment, set:

```sh
supabase secrets set EXPENSE_AI_ENABLED=true GEMINI_API_KEY=... GEMINI_MODEL=gemini-3.5-flash-lite
supabase functions deploy expense-ai-chat
```

The function caps prompts at 600 characters, history at 4 messages, output at
320 tokens, and requests at 6 per user per minute. It returns provider-reported
token usage so the client can make request cost visible. Rate limiting is
durable and server-side; clients cannot reset or bypass it by restarting.

## Sync migration

`migrations/20260729_expense_sync_v1.sql` is the additive foundation for
conflict-safe sync. It records a per-user revision for each write and retains a
tombstone for each deletion. It does not alter existing records beyond adding
revision values and does not change existing RLS policies.

Before applying any sync migration manually, export and validate a Full Backup.

If v1 was already applied, run `migrations/20260729_expense_sync_v1_1_fix_trigger_keys.sql`
immediately afterwards. It corrects the generic trigger for category and
expense rows and does not modify user data.

Apply the remaining migrations in this order:

1. `migrations/20260729_expense_sync_v2_pull.sql`
2. `migrations/20260729_expense_budget_versions.sql`
3. `migrations/20260729_expense_sync_v3_batch.sql`
4. `migrations/20260729_expense_sync_v3_1_category_delete.sql`

V2 exposes authenticated revision pulls. V3 adds an atomic batch-write RPC with
base-revision conflict checks and idempotent batch IDs. V3.1 atomically moves
linked expenses to Uncategorized before deleting their category, allowing the
normal revision triggers to publish both the expense updates and category
tombstone. Installing V3.1 does not rewrite existing records.

The budget-version migration keeps one effective-dated entry only when a
category budget changes. Existing category budgets become the historical
baseline. Re-run the V3 batch migration after installing it on an existing
project so versioned web writes are accepted. Older Mac builds remain safe:
their current-month edits are captured by the compatibility trigger.

The Mac and local HTML clients now both use these RPCs. The HTML client stores
only a rejected batch and its conflict decisions in browser local storage, and
removes that snapshot after the resolution is applied successfully.

Normal Mac sync and in-session HTML refreshes use the last applied high-water
revision and merge only returned rows plus tombstones. First load and explicit
conflict restoration intentionally use a full authenticated snapshot.
