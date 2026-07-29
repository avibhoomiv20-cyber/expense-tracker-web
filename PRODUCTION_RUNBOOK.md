# Montaire production runbook

## 1. Supabase authentication

The Next.js app uses `@supabase/ssr` cookie sessions. The root financial
workspace is server-protected, session refresh runs in `src/proxy.ts`, and all
financial responses are private and `no-store`.

In Supabase **Authentication → URL Configuration**:

- set **Site URL** to the production Vercel domain;
- add `https://<production-domain>/auth/callback`;
- add the Vercel preview-domain pattern for this project ending in
  `/auth/callback`;
- retain `http://localhost:3000/auth/callback` for local development.

Do not use a wildcard that can match deployments outside the owned Vercel team
or project.

## 2. Durable AI service

Link the Supabase CLI to the intended project, inspect the migration plan, then
apply the durable limiter before deploying the function:

```sh
supabase migration list
supabase db push --dry-run
supabase db push
supabase secrets set EXPENSE_AI_ENABLED=true GEMINI_API_KEY=<secret> GEMINI_MODEL=gemini-3.5-flash-lite
supabase functions deploy expense-ai-chat
```

Keep `EXPENSE_AI_ENABLED=false` for an emergency AI-only shutdown. The Edge
Function authenticates the caller, reads only rows allowed by RLS, sends
anonymous aggregates to Gemini, caps prompt/history/output size, and reports
provider token usage. `expense_ai_take_rate_limit` enforces six requests per
authenticated user per minute in Postgres.

## 3. Vercel environments

Set the Vercel project root to `expense-tracker-next`. Configure these variables
separately for Preview and Production:

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
```

Use a separate Supabase project for Preview when preview data must be isolated
from production. Never add `GEMINI_API_KEY` to the browser or a
`NEXT_PUBLIC_*` variable; it belongs only in Supabase Edge Function secrets.

Enable Vercel Web Analytics and Speed Insights. Analytics is emitted only for
the signed-out login route. Speed events remove query strings and fragments.
Server error instrumentation records only an error digest and route pattern,
never financial content, request bodies, URLs, headers, or user identifiers.

## 4. Release gate

For a preview deployment:

1. confirm `GET /api/health` returns `200` and the expected release;
2. verify an unauthenticated request to `/` redirects to `/login`;
3. sign in, reload, and verify the cookie session persists;
4. verify `/` returns `Cache-Control: private, no-cache, no-store`;
5. run one AI insight and confirm token usage is displayed;
6. send more than six AI requests in one minute and confirm `429` with a
   retry delay;
7. test logout, expired-session recovery, and the conflict-resolution flow;
8. inspect browser console/network for CSP or secret exposure.

Promote only the exact preview deployment that passed this gate.

## 5. Rollback

- Keep the last known-good Vercel deployment available.
- Roll back the application with the Vercel dashboard or `vercel rollback`.
- Check rollback state with `vercel rollback status`.
- For an AI incident, first set `EXPENSE_AI_ENABLED=false`; this avoids rolling
  back unrelated finance and sync functionality.
- Database migrations in this release are additive. Do not destructively roll
  them back during an incident; restore the application deployment and disable
  AI instead.
- Re-promote a verified deployment with `vercel promote <deployment-url>`.

Record the promoted deployment URL, Git commit, Supabase migration revision,
function version, and the operator in the release note.
