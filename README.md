# Montaire Web

Next.js App Router and React implementation of the ExpenseTracker web
application, designed for Vercel.

Implemented:

- Montaire Ivory, Obsidian Reserve, and Sapphire Atelier themes;
- persisted, pre-paint theme selection;
- semantic design tokens;
- premium buttons, surfaces, typography, loading, and error patterns;
- Supabase email/password authentication;
- full and revision-delta `expense_pull_sync` reads;
- atomic, idempotent `expense_apply_sync_batch` writes;
- expense, income, category-budget, and monthly-plan mutations;
- persisted mixed conflict resolution;
- tombstone application, automatic/manual refresh, JSON backup, and CSV export.
- cookie-based Supabase SSR authentication and protected financial routes;
- private/no-store financial responses, security headers, and no-index metadata;
- privacy-filtered Vercel Analytics, Speed Insights, and server error telemetry;
- a public, metadata-only deployment health check at `/api/health`.

## Getting Started

```bash
cp .env.example .env.local
pnpm dev
```

Open `http://localhost:3000`.

Required Vercel variables:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

The publishable key is safe for the browser. Supabase Row Level Security and
the authenticated V3 RPCs continue to enforce user ownership.

AI secrets belong to the Supabase Edge Function, not to the Next.js/Vercel
runtime. See [`PRODUCTION_RUNBOOK.md`](PRODUCTION_RUNBOOK.md) for
deployment, callback, preview, production, and rollback steps.
