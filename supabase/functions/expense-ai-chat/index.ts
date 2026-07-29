import { createClient } from "npm:@supabase/supabase-js@2.110.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (Deno.env.get("EXPENSE_AI_ENABLED") !== "true") return json({ error: "The assistant is not enabled." }, 503);

  const authorization = request.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  if (!authorization?.startsWith("Bearer ") || !url || !key || !geminiKey) {
    return json({ error: "The assistant is not configured." }, 503);
  }

  const supabase = createClient(url, key, {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  });
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return json({ error: "Sign in to use the assistant." }, 401);

  const body = await request.json().catch(() => ({}));
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 600) : "";
  const selectedMonth = typeof body.selectedMonth === "string" && /^\d{4}-\d{2}$/.test(body.selectedMonth)
    ? body.selectedMonth : new Date().toISOString().slice(0, 7);
  const history = sanitizeHistory(body.history);
  if (!message) return json({ error: "Ask a question first." }, 400);

  const { data: rateLimit, error: rateLimitError } = await supabase.rpc(
    "expense_ai_take_rate_limit",
    { p_limit: 6, p_window_seconds: 60 },
  );
  if (rateLimitError) {
    console.error("AI rate limit check failed", rateLimitError.code);
    return json({ error: "The private assistant is temporarily unavailable." }, 503);
  }
  if (!rateLimit?.allowed) {
    const retryAfter = Math.max(1, Number(rateLimit?.retry_after_seconds ?? 60));
    return json(
      { error: "Too many requests. Try again in a minute.", retryAfter },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  const [{ data: categories, error: categoryError }, { data: expenses, error: expenseError }, { data: incomes, error: incomeError }, { data: plan, error: planError }] = await Promise.all([
    supabase.from("expense_categories").select("id,type,monthly_budget_cents,budget_versions").order("sort_order"),
    supabase.from("expenses").select("category_id,expense_type,amount_cents,spent_on").gte("spent_on", monthStart(selectedMonth)).lt("spent_on", monthEnd(selectedMonth)),
    supabase.from("income_entries").select("amount_cents,received_on").gte("received_on", monthStart(selectedMonth)).lt("received_on", monthEnd(selectedMonth)),
    supabase.from("monthly_budget_settings").select("planned_income_cents").eq("year", Number(selectedMonth.slice(0, 4))).eq("month", Number(selectedMonth.slice(5, 7))).maybeSingle(),
  ]);
  const dataError = categoryError ?? expenseError ?? incomeError ?? planError;
  if (dataError) {
    console.error("AI context query failed", dataError.code);
    return json({ error: "The private assistant is temporarily unavailable." }, 500);
  }

  // Names, descriptions, notes, email addresses, and raw transaction records are never sent to the model.
  const context = buildContext(categories ?? [], expenses ?? [], incomes ?? [], plan?.planned_income_cents ?? 0, selectedMonth);
  const model = Deno.env.get("GEMINI_MODEL")?.trim() || "gemini-3.5-flash-lite";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "You are a careful, read-only personal budgeting assistant. Use only FINANCIAL_CONTEXT. Lead with the answer, name the selected month, show numbers behind any claim, and state missing data. Do not invent facts or write/change data. Do not give investment, tax, legal, lending, or personalised financial advice. Keep the reply under 180 words." }, { text: `FINANCIAL_CONTEXT\n${JSON.stringify(context)}` }] },
      contents: [...history.map((item) => ({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.content }] })), { role: "user", parts: [{ text: message }] }],
      generationConfig: { maxOutputTokens: 320 },
    }),
  });
  const payload = await response.json();
  if (!response.ok) {
    console.error("AI provider request failed", response.status);
    return json({ error: response.status === 429 ? "Too many requests. Try again in a minute." : "The private assistant is temporarily unavailable." }, response.status === 429 ? 429 : 502);
  }
  const answer = payload?.candidates?.flatMap((candidate: { content?: { parts?: Array<{ text?: string }> } }) => candidate.content?.parts ?? []).map((part: { text?: string }) => part.text ?? "").join("\n").trim();
  const usage = payload?.usageMetadata
    ? {
        promptTokens: Number(payload.usageMetadata.promptTokenCount ?? 0),
        outputTokens: Number(payload.usageMetadata.candidatesTokenCount ?? 0),
        totalTokens: Number(payload.usageMetadata.totalTokenCount ?? 0),
      }
    : null;
  return answer ? json({ answer, sourceSummary: context.sourceSummary, usage }) : json({ error: "The assistant returned no answer." }, 502);
});

function buildContext(categories: Array<{ id: string; type: string; monthly_budget_cents: number; budget_versions?: Array<{ effective_from: string; budget_cents: number }> }>, expenses: Array<{ category_id: string | null; expense_type: string; amount_cents: number }>, incomes: Array<{ amount_cents: number }>, plannedIncomeCents: number, month: string) {
  const typeTotals: Record<string, number> = {};
  const budgetByTypeCents: Record<string, number> = {};
  const categoryType = new Map(categories.map((item) => [item.id, item.type]));
  for (const item of categories) {
    const effectiveDate = `${month}-01`;
    const active = [...(item.budget_versions ?? [])].filter((version) => version.effective_from <= effectiveDate).sort((left, right) => left.effective_from.localeCompare(right.effective_from)).at(-1);
    budgetByTypeCents[item.type] = (budgetByTypeCents[item.type] ?? 0) + Number(active?.budget_cents ?? item.monthly_budget_cents ?? 0);
  }
  for (const item of expenses) {
    const type = categoryType.get(item.category_id ?? "") ?? item.expense_type ?? "uncategorized";
    typeTotals[type] = (typeTotals[type] ?? 0) + Number(item.amount_cents);
  }
  const spentCents = expenses.reduce((sum, item) => sum + Number(item.amount_cents), 0);
  const incomeCents = incomes.reduce((sum, item) => sum + Number(item.amount_cents), 0);
  return { selectedMonth: month, plannedIncomeCents: Number(plannedIncomeCents), incomeCents, spentCents, remainingCents: incomeCents - spentCents, budgetByTypeCents, spendingByTypeCents: typeTotals, sourceSummary: { incomeRecords: incomes.length, expenseRecords: expenses.length, categoryGroups: Object.keys(budgetByTypeCents).length } };
}

function monthStart(month: string) { return `${month}-01`; }
function monthEnd(month: string) { const [year, value] = month.split("-").map(Number); return `${year + (value === 12 ? 1 : 0)}-${String(value === 12 ? 1 : value + 1).padStart(2, "0")}-01`; }
function sanitizeHistory(value: unknown): Array<{ role: "user" | "assistant"; content: string }> { return Array.isArray(value) ? value.slice(-4).flatMap((item) => item && typeof item === "object" && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" && item.content.trim() ? [{ role: item.role, content: item.content.trim().slice(0, 500) }] : []) : []; }
function json(body: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, ...headers, "Content-Type": "application/json" } }); }
