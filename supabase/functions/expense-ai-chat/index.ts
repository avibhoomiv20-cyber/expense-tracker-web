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
  const isMacClient = body.client === "mac";
  const powerUserID = Deno.env.get("GEMINI_POWER_USER_ID")?.trim() ?? "";
  const isPersonalMac = isMacClient && powerUserID.length > 0 && user.id === powerUserID;
  const messageLimit = isPersonalMac ? 12000 : 4000;
  const historyLimit = isPersonalMac ? 24 : 12;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const selectedMonth = typeof body.selectedMonth === "string" && /^\d{4}-\d{2}$/.test(body.selectedMonth)
    ? body.selectedMonth : new Date().toISOString().slice(0, 7);
  const history = sanitizeHistory(body.history, historyLimit, isPersonalMac ? 16000 : 8000);
  if (!message) return json({ error: "Ask a question first." }, 400);
  if (message.length > messageLimit) {
    return json({ error: `Keep the question under ${messageLimit.toLocaleString("en-US")} characters.` }, 400);
  }

  const { data: rateLimit, error: rateLimitError } = await supabase.rpc(
    "expense_ai_take_rate_limit",
    { p_limit: isPersonalMac ? 30 : 6, p_window_seconds: 60 },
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

  const [categoryResult, expenseResult, incomeResult, planResult] = await Promise.all([
    fetchAllRows<CategoryRow>((from, to) =>
      supabase.from("expense_categories")
        .select("id,name,type,monthly_budget_cents,budget_versions")
        .eq("user_id", user.id)
        .order("sort_order")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<ExpenseRow>((from, to) =>
      supabase.from("expenses")
        .select("id,category_id,expense_type,amount_cents,spent_on")
        .eq("user_id", user.id)
        .order("spent_on")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<IncomeRow>((from, to) =>
      supabase.from("income_entries")
        .select("id,amount_cents,received_on")
        .eq("user_id", user.id)
        .order("received_on")
        .order("id")
        .range(from, to)
    ),
    fetchAllRows<PlanRow>((from, to) =>
      supabase.from("monthly_budget_settings")
        .select("year,month,planned_income_cents")
        .eq("user_id", user.id)
        .order("year")
        .order("month")
        .range(from, to)
    ),
  ]);
  const dataError = categoryResult.error ?? expenseResult.error ?? incomeResult.error ?? planResult.error;
  if (dataError) {
    console.error("AI context query failed", dataError);
    return json({ error: "The private assistant is temporarily unavailable." }, 500);
  }

  // Only category names and aggregates are sent. Transaction descriptions, notes, email
  // addresses, record IDs, and individual transactions never leave Supabase.
  const context = convertMoneyToINR(buildContext(
    categoryResult.rows,
    expenseResult.rows,
    incomeResult.rows,
    planResult.rows,
    selectedMonth,
  ));
  const model = isPersonalMac
    ? Deno.env.get("GEMINI_MAC_MODEL")?.trim()
      || Deno.env.get("GEMINI_MODEL")?.trim()
      || "gemini-3.6-flash"
    : Deno.env.get("GEMINI_WEB_MODEL")?.trim() || "gemini-3.5-flash-lite";
  console.log("AI profile selected", {
    profile: isPersonalMac ? "personal-mac" : "standard-web",
    model,
  });
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "You are a capable, conversational, read-only personal finance copilot. Answer the user's actual question without narrowing, rewriting, or substituting it. Use only FINANCIAL_CONTEXT for claims about their finances; you may use general budgeting knowledge to explain options and clearly label assumptions. The context contains the signed-in user's complete available history. IMPORTANT: every monetary field ending in INR is already rupees, not paise; never multiply or divide it by 100. Format INR using Indian digit grouping (for example ₹46,000 and ₹1,25,000), never $. The selected month is only the current UI focus, not a restriction. Support follow-up questions using CHAT_HISTORY. For recommendations, use categoryStatistics, state the period used, distinguish calendar-month and active-month averages, treat irregular or annual costs as sinking funds, and keep savings/investments separate from spending. Do not infer that a category ended from a zero month. Check arithmetic against supplied totals. Default response style: begin with the direct answer in one or two sentences, then use short headings and at most six concise bullets; stay under 250 words unless the user explicitly asks for detail, a full analysis, a table, or a plan. Avoid wide Markdown tables, long preambles, repeated privacy explanations, and generic disclaimers. Provide comparisons, scenarios, and concrete next steps when useful. State genuinely missing data instead of inventing it. Never write or change data. Avoid tax, legal, investment-product, or lending instructions; offer general educational context when relevant." }, { text: `FINANCIAL_CONTEXT\n${JSON.stringify(context)}` }] },
      contents: [...history.map((item) => ({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: item.content }] })), { role: "user", parts: [{ text: message }] }],
      generationConfig: {
        maxOutputTokens: isPersonalMac ? 65536 : 1800,
        thinkingConfig: { thinkingLevel: isPersonalMac ? "high" : "medium" },
      },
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
  return answer
    ? json({
        answer,
        sourceSummary: context.sourceSummary,
        usage,
        assistantProfile: isPersonalMac ? "personal" : "standard",
        model,
      })
    : json({ error: "The assistant returned no answer." }, 502);
});

type CategoryRow = { id: string; name: string; type: string; monthly_budget_cents: number; budget_versions?: Array<{ effective_from: string; budget_cents: number }> };
type ExpenseRow = { id: string; category_id: string | null; expense_type: string; amount_cents: number; spent_on: string };
type IncomeRow = { id: string; amount_cents: number; received_on: string };
type PlanRow = { year: number; month: number; planned_income_cents: number };

async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }>,
): Promise<{ rows: T[]; error: string | null }> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { rows: [], error: error.code ?? error.message ?? "query_failed" };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < pageSize) return { rows, error: null };
  }
}

function buildContext(
  categories: CategoryRow[],
  expenses: ExpenseRow[],
  incomes: IncomeRow[],
  plans: PlanRow[],
  selectedMonth: string,
) {
  const categoryByID = new Map(categories.map((item) => [item.id, item]));
  const planByMonth = new Map(plans.map((item) => [
    `${item.year}-${String(item.month).padStart(2, "0")}`,
    Number(item.planned_income_cents),
  ]));
  const observedMonths = [
    selectedMonth,
    ...expenses.map((item) => item.spent_on.slice(0, 7)),
    ...incomes.map((item) => item.received_on.slice(0, 7)),
    ...planByMonth.keys(),
  ].filter((value) => /^\d{4}-\d{2}$/.test(value));
  const firstMonth = observedMonths.sort()[0] ?? selectedMonth;
  const lastMonth = observedMonths.sort().at(-1) ?? selectedMonth;
  const months = monthSequence(firstMonth, lastMonth);

  const monthly = months.map((month) => {
    const monthExpenses = expenses.filter((item) => item.spent_on.startsWith(month));
    const monthIncomes = incomes.filter((item) => item.received_on.startsWith(month));
    const spendingByCategoryCents: Record<string, number> = {};
    const spendingByTypeCents: Record<string, number> = {};
    const budgetByCategoryCents: Record<string, number> = {};
    const budgetByTypeCents: Record<string, number> = {};

    for (const category of categories) {
      const budget = activeBudget(category, month);
      budgetByCategoryCents[category.name] = (budgetByCategoryCents[category.name] ?? 0) + budget;
      budgetByTypeCents[category.type] = (budgetByTypeCents[category.type] ?? 0) + budget;
    }
    for (const expense of monthExpenses) {
      const category = categoryByID.get(expense.category_id ?? "");
      const categoryName = category?.name ?? "Uncategorized";
      const type = category?.type ?? expense.expense_type ?? "uncategorized";
      spendingByCategoryCents[categoryName] = (spendingByCategoryCents[categoryName] ?? 0) + Number(expense.amount_cents);
      spendingByTypeCents[type] = (spendingByTypeCents[type] ?? 0) + Number(expense.amount_cents);
    }
    const incomeCents = monthIncomes.reduce((sum, item) => sum + Number(item.amount_cents), 0);
    const spentCents = monthExpenses.reduce((sum, item) => sum + Number(item.amount_cents), 0);
    return {
      month,
      plannedIncomeCents: planByMonth.get(month) ?? 0,
      incomeCents,
      spentCents,
      remainingCents: incomeCents - spentCents,
      budgetByCategoryCents,
      spendingByCategoryCents,
      budgetByTypeCents,
      spendingByTypeCents,
    };
  });

  const yearly = Object.values(monthly.reduce<Record<string, { year: string; incomeCents: number; spentCents: number; remainingCents: number }>>((result, item) => {
    const year = item.month.slice(0, 4);
    result[year] ??= { year, incomeCents: 0, spentCents: 0, remainingCents: 0 };
    result[year].incomeCents += item.incomeCents;
    result[year].spentCents += item.spentCents;
    result[year].remainingCents += item.remainingCents;
    return result;
  }, {}));

  const categoryKeys = new Map<string, { name: string; type: string }>();
  for (const category of categories) {
    categoryKeys.set(`${category.type}\u0000${category.name}`, {
      name: category.name,
      type: category.type,
    });
  }
  const categoryStatistics = [...categoryKeys.values()].map((category) => {
    const monthlyValues = monthly.map((item) => item.spendingByCategoryCents[category.name] ?? 0);
    const activeValues = monthlyValues.filter((amount) => amount > 0);
    const totalCents = monthlyValues.reduce((sum, amount) => sum + amount, 0);
    return {
      category: category.name,
      type: category.type,
      monthsInRange: monthly.length,
      activeMonths: activeValues.length,
      totalCents,
      averagePerCalendarMonthCents: Math.round(totalCents / Math.max(monthly.length, 1)),
      averageActiveMonthCents: Math.round(totalCents / Math.max(activeValues.length, 1)),
      highestMonthCents: Math.max(...monthlyValues, 0),
      selectedMonthBudgetCents: categories
        .filter((item) => item.name === category.name && item.type === category.type)
        .reduce((sum, item) => sum + activeBudget(item, selectedMonth), 0),
    };
  });

  return {
    currency: "INR",
    moneyUnit: "rupees",
    selectedMonth,
    availableRange: { firstMonth, lastMonth },
    monthly,
    yearly,
    categoryStatistics,
    sourceSummary: {
      incomeRecords: incomes.length,
      expenseRecords: expenses.length,
      categoryGroups: categories.length,
      monthsAvailable: months.length,
      yearsAvailable: yearly.length,
    },
  };
}

function convertMoneyToINR<T>(value: T): any {
  if (Array.isArray(value)) return value.map(convertMoneyToINR);
  if (!value || typeof value !== "object") return value;
  const converted: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key.endsWith("Cents") && typeof item === "number") {
      converted[`${key.slice(0, -5)}INR`] = item / 100;
    } else if (key.endsWith("Cents") && item && typeof item === "object" && !Array.isArray(item)) {
      converted[`${key.slice(0, -5)}INR`] = Object.fromEntries(
        Object.entries(item as Record<string, number>).map(([name, amount]) => [name, Number(amount) / 100]),
      );
    } else {
      converted[key] = convertMoneyToINR(item);
    }
  }
  return converted;
}

function activeBudget(category: CategoryRow, month: string) {
  const effectiveDate = `${month}-01`;
  const active = [...(category.budget_versions ?? [])]
    .filter((version) => version.effective_from <= effectiveDate)
    .sort((left, right) => left.effective_from.localeCompare(right.effective_from))
    .at(-1);
  return Number(active?.budget_cents ?? category.monthly_budget_cents ?? 0);
}

function monthSequence(first: string, last: string) {
  const [firstYear, firstMonth] = first.split("-").map(Number);
  const [lastYear, lastMonth] = last.split("-").map(Number);
  const result: string[] = [];
  let year = firstYear;
  let month = firstMonth;
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    result.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return result;
}

function sanitizeHistory(
  value: unknown,
  messageCount: number,
  characterLimit: number,
): Array<{ role: "user" | "assistant"; content: string }> {
  return Array.isArray(value)
    ? value.slice(-messageCount).flatMap((item) => {
        if (
          !item || typeof item !== "object"
          || (item.role !== "user" && item.role !== "assistant")
          || typeof item.content !== "string"
        ) return [];
        const content = item.content.trim();
        return content && content.length <= characterLimit ? [{ role: item.role, content }] : [];
      })
    : [];
}
function json(body: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, ...headers, "Content-Type": "application/json" } }); }
