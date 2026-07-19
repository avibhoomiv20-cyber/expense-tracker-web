const SUPABASE_URL = "https://hskiqwpbpsjjfzhezzzu.supabase.co";
const SUPABASE_KEY = "sb_publishable_qsngaCPYG81fprRPQ8FUUg_u6Ix6x3J";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const TYPES = [
  { id: "regular", title: "Regular", colors: ["#4b93f1", "#2ab0c2"] },
  { id: "irregular", title: "Irregular", colors: ["#a760e8", "#e46aa0"] },
  { id: "variable", title: "Variable", colors: ["#f0932f", "#d6a91f"] },
  { id: "obligations", title: "Obligations", colors: ["#e75d55", "#b86e52"] },
  { id: "savings", title: "Savings", colors: ["#37ad66", "#28ad99"] },
  { id: "assets", title: "Assets", colors: ["#7282e8", "#399eb2"] }
];

const DEFAULT_CATEGORIES = [
  ["Rent", "regular", 4600000], ["Internet Bill", "regular", 300000], ["Current bill", "regular", 180000],
  ["Daarvikka school fee", "regular", 0], ["Maid", "regular", 300000],
  ["Electronics", "irregular", 0], ["Traveling", "irregular", 500000], ["Health Care", "irregular", 300000],
  ["Gifts", "irregular", 400000], ["EMI", "irregular", 2900000], ["Savings", "irregular", 4700000],
  ["MSG", "irregular", 0], ["BR", "irregular", 0],
  ["Housecare", "variable", 650000], ["Groceries", "variable", 650000], ["Dining out", "variable", 200000],
  ["Vehicle maintenance/Fuel", "variable", 400000], ["Personal care", "variable", 100000], ["Misc", "variable", 200000],
  ["Entertainment", "variable", 200000], ["Tours", "variable", 500000],
  ["HDFC car Loan", "obligations", 0], ["Gold loan", "obligations", 0], ["Bajaj finserv", "obligations", 0],
  ["Credit card", "obligations", 0],
  ["Mutual Funds", "savings", 0], ["SSY", "savings", 0], ["LIC", "savings", 0], ["Shares", "savings", 0],
  ["Chit", "savings", 0], ["PF", "savings", 0], ["Pension", "savings", 0], ["Given Out", "savings", 0],
  ["Emergency Needs", "savings", 0],
  ["Car", "assets", 0], ["Electronic gadgets", "assets", 0], ["Household electric items", "assets", 0],
  ["Misc things", "assets", 0], ["Cycle", "assets", 0], ["House Advance", "assets", 0]
];

const state = {
  user: null,
  view: "summary",
  selectedDate: new Date(),
  categories: [],
  expenses: [],
  incomes: [],
  monthlySettings: [],
  activeSheetType: "regular",
  charts: {}
};

const $ = (id) => document.getElementById(id);
const content = $("content");

function rupees(cents) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
  }).format((Number(cents) || 0) / 100);
}

function moneyText(cents) {
  return cents ? rupees(cents) : "-";
}

function isoDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function monthKey(date = state.selectedDate) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function currentYear() {
  return state.selectedDate.getFullYear();
}

function currentMonth() {
  return state.selectedDate.getMonth() + 1;
}

function isSelectedMonth(date) {
  return isoDate(date).startsWith(monthKey());
}

function typeMeta(type) {
  return TYPES.find((item) => item.id === type) || TYPES[2];
}

function tint(type, index = 0) {
  const meta = typeMeta(type);
  return meta.colors[index % meta.colors.length];
}

function setSync(message, kind = "busy") {
  const pill = $("syncPill");
  pill.textContent = message;
  pill.className = `sync-pill ${kind}`;
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 2600);
}

function friendlyError(error) {
  return error?.message || "Something went wrong";
}

async function init() {
  wireEvents();
  const { data } = await db.auth.getSession();
  state.user = data.session?.user || null;
  if (state.user) await loadApp();
  else showAuth();
}

function wireEvents() {
  $("signInBtn").addEventListener("click", () => signIn(false));
  $("signUpBtn").addEventListener("click", () => signIn(true));
  $("prevMonth").addEventListener("click", () => moveMonth(-1));
  $("nextMonth").addEventListener("click", () => moveMonth(1));
  $("quickExpenseBtn").addEventListener("click", () => openExpenseDialog());
  $("quickIncomeBtn").addEventListener("click", () => openIncomeDialog());
  $("saveEntryBtn").addEventListener("click", saveDialog);
  $("deleteEntryBtn").addEventListener("click", deleteDialogRecord);
  $("nav").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-view]");
    if (!button) return;
    state.view = button.dataset.view;
    document.querySelectorAll(".nav button").forEach((item) => item.classList.toggle("active", item === button));
    render();
  });
}

async function signIn(isSignUp) {
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  $("authStatus").textContent = isSignUp ? "Creating account..." : "Signing in...";

  const result = isSignUp
    ? await db.auth.signUp({ email, password })
    : await db.auth.signInWithPassword({ email, password });

  if (result.error) {
    $("authStatus").textContent = friendlyError(result.error);
    return;
  }

  if (!result.data.session && isSignUp) {
    $("authStatus").textContent = "Check your email to verify the account, then sign in.";
    return;
  }

  state.user = result.data.user;
  await loadApp();
}

function showAuth() {
  $("authCard").classList.remove("hidden");
  $("appView").classList.add("hidden");
  setSync("Not signed in", "");
}

async function loadApp() {
  $("authCard").classList.add("hidden");
  $("appView").classList.remove("hidden");
  setSync("Loading data...", "busy");
  await refreshData();
  if (!state.categories.length) await seedDefaultCategories();
  await refreshData();
  setSync("Synced just now", "ok");
  render();
}

async function refreshData() {
  const [categoryResult, expenseResult, incomeResult, settingResult] = await Promise.all([
    db.from("expense_categories").select("*").order("sort_order"),
    db.from("expenses").select("*").order("spent_on", { ascending: false }),
    db.from("income_entries").select("*").order("received_on", { ascending: false }),
    db.from("monthly_budget_settings").select("*")
  ]);
  const error = categoryResult.error || expenseResult.error || incomeResult.error || settingResult.error;
  if (error) throw error;
  state.categories = categoryResult.data || [];
  state.expenses = expenseResult.data || [];
  state.incomes = incomeResult.data || [];
  state.monthlySettings = settingResult.data || [];
}

async function seedDefaultCategories() {
  const existing = new Set(state.categories.map((item) => `${item.type}:${item.name.toLowerCase()}`));
  const rows = DEFAULT_CATEGORIES
    .filter(([name, type]) => !existing.has(`${type}:${name.toLowerCase()}`))
    .map(([name, type, budget], index) => ({
    id: crypto.randomUUID(),
    user_id: state.user.id,
    name,
    type,
    monthly_budget_cents: budget,
    sort_order: state.categories.length + index,
    is_default: true,
    updated_at: new Date().toISOString()
  }));
  if (!rows.length) return;
  const { error } = await db.from("expense_categories").upsert(rows);
  if (error) throw error;
}

function monthData() {
  const expenses = state.expenses.filter((item) => item.spent_on?.startsWith(monthKey()));
  const incomes = state.incomes.filter((item) => item.received_on?.startsWith(monthKey()));
  const spent = expenses.reduce((sum, item) => sum + Number(item.amount_cents || 0), 0);
  const income = incomes.reduce((sum, item) => sum + Number(item.amount_cents || 0), 0);
  const budget = state.categories
    .filter((item) => item.type !== "assets")
    .reduce((sum, item) => sum + Number(item.monthly_budget_cents || 0), 0);
  const planned = currentSetting()?.planned_income_cents || 0;
  return { expenses, incomes, spent, income, budget, planned, left: income - spent };
}

function currentSetting() {
  return state.monthlySettings.find((item) => item.year === currentYear() && item.month === currentMonth());
}

function spentForCategory(category, expenses = monthData().expenses) {
  return expenses
    .filter((item) => item.category_id === category.id || item.category_name === category.name)
    .reduce((sum, item) => sum + Number(item.amount_cents || 0), 0);
}

function render() {
  $("monthLabel").textContent = state.selectedDate.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  $("viewTitle").textContent = state.view[0].toUpperCase() + state.view.slice(1);
  destroyCharts();
  const views = {
    summary: renderSummary,
    sheet: renderSheet,
    records: renderRecords,
    year: renderYear,
    insights: renderInsights,
    budget: renderBudget,
    settings: renderSettings
  };
  views[state.view]();
}

function heroHtml(data) {
  return `
    <section class="hero summary-hero">
      <div class="summary-hero-main">
        <p class="eyebrow">Available this month</p>
        <div class="big-money ${data.left < 0 ? "red" : "green"}">${rupees(data.left)}</div>
      </div>
      <div class="summary-hero-totals">
        <div class="summary-total"><span>Income</span><strong class="green">${rupees(data.income)}</strong></div>
        <div class="summary-total"><span>Spent</span><strong class="red">${rupees(data.spent)}</strong></div>
      </div>
    </section>
    <section class="grid metrics">
      ${metric("Planned Income", data.planned, "green")}
      ${metric("Actual Income", data.income, "green")}
      ${metric("Budget", data.budget, "blue")}
      ${metric("Left", data.left, data.left < 0 ? "red" : "green")}
    </section>`;
}

function metric(title, amount, color) {
  return `<div class="metric"><p>${title}</p><strong class="${color}">${moneyText(amount)}</strong></div>`;
}

function renderSummary() {
  const data = monthData();
  const uncategorized = data.expenses.filter((item) => !item.category_id).length;
  const healthRatio = data.budget ? Math.min(data.spent / data.budget, 1) : 0;
  const overBudget = data.spent > data.budget;
  content.innerHTML = `
    ${heroHtml(data)}
    ${!data.planned ? `<button class="summary-plan-callout" id="setPlannedIncome"><span>◎</span><div><strong>Set planned income in Budget</strong><small>Add expected monthly income so Summary can compare planned vs actual.</small></div></button>` : ""}
    <section class="panel budget-health">
      <div class="section-title"><h3>Budget Health</h3><strong class="${overBudget ? "red" : "green"}">${overBudget ? "Over planned" : "On track"}</strong></div>
      <div class="health-track"><span class="${overBudget ? "over" : ""}" style="width:${Math.max(3, healthRatio * 100)}%"></span></div>
      <p class="small-muted">Planned ${rupees(data.budget)} for expenses</p>
    </section>
    <section class="panel summary-actions">
      <h3>Add Entry</h3>
      <div class="summary-action-buttons">
        <button class="btn danger" onclick="openExpenseDialog()">↑&nbsp; Expense</button>
        <button class="btn success" onclick="openIncomeDialog()">↓&nbsp; Income</button>
      </div>
      <p class="small-muted">${uncategorized ? `${uncategorized} item needs category.` : "All monthly entries are categorized."}</p>
    </section>
    <section class="summary-types">
      <div class="section-title"><h3>Spending By Type</h3><button class="btn secondary" id="toggleTypes">Expand All</button></div>
      <div class="grid" id="typeSummary"></div>
    </section>`;
  renderTypeSummary(data.expenses);
  $("toggleTypes").addEventListener("click", () => toggleAllAccordions("typeSummary", "toggleTypes"));
  $("setPlannedIncome")?.addEventListener("click", () => {
    state.view = "budget";
    document.querySelectorAll(".nav button").forEach((item) => item.classList.toggle("active", item.dataset.view === "budget"));
    render();
  });
}

function renderTypeSummary(expenses) {
  $("typeSummary").innerHTML = TYPES.filter((type) => type.id !== "assets").map((type, typeIndex) => {
    const cats = state.categories.filter((cat) => cat.type === type.id);
    const budget = cats.reduce((sum, cat) => sum + Number(cat.monthly_budget_cents || 0), 0);
    const spent = cats.reduce((sum, cat) => sum + spentForCategory(cat, expenses), 0);
    const rows = cats.map((cat, index) => {
      const actual = spentForCategory(cat, expenses);
      return `<div class="summary-category-row">
        <strong><span class="category-dot" style="background:${tint(type.id, index)}"></span>${cat.name}</strong>
        <div class="amount-stack"><span>Budget</span><strong class="blue">${moneyText(cat.monthly_budget_cents)}</strong></div>
        <div class="amount-stack"><span>Spent</span><strong class="red">${moneyText(actual)}</strong></div>
        <div class="amount-stack"><span>Left</span><strong class="${cat.monthly_budget_cents - actual < 0 ? "red" : "green"}">${moneyText(cat.monthly_budget_cents - actual)}</strong></div>
      </div>`;
    }).join("");
    const over = spent > budget;
    const typeRatio = budget ? Math.min(spent / budget, 1) : 0;
    return `<div class="accordion summary-type-card" style="--type-color:${tint(type.id, typeIndex)}">
      <button class="accordion-head" type="button" aria-expanded="false" onclick="toggleAccordion(this)">
        <strong><span class="type-dot"></span>${type.title}${over ? '<em>Over</em>' : ""}</strong>
        <div class="amount-stack"><span>Budget</span><strong class="blue">${moneyText(budget)}</strong></div>
        <div class="amount-stack"><span>Spent</span><strong class="red">${moneyText(spent)}</strong></div>
        <div class="amount-stack"><span>Left</span><strong class="${budget - spent < 0 ? "red" : "green"}">${moneyText(budget - spent)}</strong></div>
        <span class="accordion-chevron" aria-hidden="true">⌄</span>
      </button>
      <div class="type-progress"><span class="${over ? "over" : ""}" style="width:${Math.max(2, typeRatio * 100)}%"></span></div>
      <div class="child-list hidden">${rows || `<p class="small-muted">No categories</p>`}</div>
    </div>`;
  }).join("");
}

function renderSheet() {
  const data = monthData();
  content.innerHTML = `
    <section class="grid metrics sheet-metrics">
      ${metric("Income", data.income, "green")}
      ${metric("Budget", data.budget, "blue")}
      ${metric("Spent", data.spent, "red")}
      ${metric("Left", data.left, data.left < 0 ? "red" : "green")}
    </section>
    <section class="panel sheet-controls">
      <div class="section-title">
        <div class="type-tabs sheet-tabs">${TYPES.map((type) => `<button class="${state.activeSheetType === type.id ? "active" : ""}" data-type="${type.id}"><span aria-hidden="true">${state.activeSheetType === type.id ? "✓" : "○"}</span>${type.title}</button>`).join("")}</div>
        <button class="btn secondary" id="toggleSheet">Expand All</button>
      </div>
    </section>
    <div id="sheetRows" class="grid"></div>`;
  document.querySelector(".type-tabs").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-type]");
    if (!button) return;
    state.activeSheetType = button.dataset.type;
    renderSheet();
  });
  $("toggleSheet").addEventListener("click", () => toggleAllAccordions("sheetRows", "toggleSheet"));
  const cats = state.categories.filter((cat) => cat.type === state.activeSheetType);
  $("sheetRows").innerHTML = cats.length ? cats.map((cat, index) => {
    const entries = data.expenses.filter((item) => item.category_id === cat.id || item.category_name === cat.name);
    const spent = spentForCategory(cat, data.expenses);
    const entryRows = entries.map((entry) => `<div class="entry-row">
      <span>${entry.title || entry.notes || cat.name}</span>
      <span class="entry-date">${new Date(`${entry.spent_on}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
      <strong class="red">${rupees(entry.amount_cents)}</strong>
      <button class="entry-edit" onclick="openExpenseDialog('${entry.id}')" title="Edit entry">✎</button>
    </div>`).join("");
    return `<div class="accordion sheet-category" style="--category-color:${tint(cat.type, index)}; background:${tint(cat.type, index)}12">
      <div class="sheet-accordion-head">
        <button class="collapse-toggle" type="button" aria-expanded="false" onclick="toggleAccordion(this)" title="Show entries"><span class="collapse-icon" aria-hidden="true">›</span></button>
        <div class="category-title" onclick="toggleAccordion(this)">
          <strong>${cat.name}</strong>
          <span>${entries.length ? `${entries.length} ${entries.length === 1 ? "record" : "records"}` : typeMeta(cat.type).title}</span>
        </div>
        <div class="amount-stack"><span>Budget</span><strong class="blue">${moneyText(cat.monthly_budget_cents)}</strong></div>
        <div class="amount-stack"><span>Spent</span><strong class="red">${moneyText(spent)}</strong></div>
        <div class="amount-stack"><span>Left</span><strong class="${cat.monthly_budget_cents - spent < 0 ? "red" : "green"}">${moneyText(cat.monthly_budget_cents - spent)}</strong></div>
        <button class="btn compact-action" onclick="openExpenseDialog(null, '${cat.id}')">＋ Add</button>
      </div>
      <div class="child-list hidden">
        ${entryRows || `<p class="small-muted">No entries yet</p>`}
      </div>
    </div>`;
  }).join("") : `<p class="small-muted">No categories in this type.</p>`;
  $("sheetRows").insertAdjacentHTML("beforebegin", `<div class="sheet-column-head"><span>Category</span><span>Budget</span><span>Actual</span><span>Left</span><span></span></div>`);
}

function renderRecords() {
  const data = monthData();
  const rows = [
    ...data.incomes.map((item) => ({ kind: "income", id: item.id, date: item.received_on, title: item.source, amount: item.amount_cents })),
    ...data.expenses.map((item) => ({ kind: "expense", id: item.id, date: item.spent_on, title: item.title || item.notes || item.category_name || "Expense", amount: item.amount_cents }))
  ].sort((a, b) => b.date.localeCompare(a.date));
  content.innerHTML = `<section class="panel">
    <div class="section-title"><h3>Monthly Records</h3><button class="btn secondary" onclick="exportCSV()">Export CSV</button></div>
    <div class="records-list" style="margin-top:12px">
      ${rows.map((row) => `<div class="record-row">
        <div><strong>${row.title}</strong><p class="small-muted">${row.date} · ${row.kind}</p></div>
        <strong class="${row.kind === "income" ? "green" : "red"}">${rupees(row.amount)}</strong>
        <button class="btn secondary" onclick="${row.kind === "income" ? `openIncomeDialog('${row.id}')` : `openExpenseDialog('${row.id}')`}">Edit</button>
      </div>`).join("") || `<p class="small-muted">No records for this month.</p>`}
    </div>
  </section>`;
}

function renderYear() {
  const year = currentYear();
  const months = Array.from({ length: 12 }, (_, index) => index + 1);
  content.innerHTML = `<section class="panel">
    <div class="section-title"><h3>${year} Year View</h3><button class="btn secondary" id="toggleYear">Expand All</button></div>
    <div class="grid" id="yearRows" style="margin-top:12px">
      ${months.map((month) => yearMonthHtml(year, month)).join("")}
    </div>
  </section>`;
  $("toggleYear").addEventListener("click", () => toggleAllAccordions("yearRows", "toggleYear"));
}

function yearMonthHtml(year, month) {
  const key = `${year}-${String(month).padStart(2, "0")}`;
  const expenses = state.expenses.filter((item) => item.spent_on?.startsWith(key));
  const incomes = state.incomes.filter((item) => item.received_on?.startsWith(key));
  const spent = expenses.reduce((sum, item) => sum + item.amount_cents, 0);
  const income = incomes.reduce((sum, item) => sum + item.amount_cents, 0);
  const children = TYPES.filter((type) => type.id !== "assets").map((type, index) => {
    const cats = state.categories.filter((cat) => cat.type === type.id);
    const typeSpent = cats.reduce((sum, cat) => sum + spentForCategory(cat, expenses), 0);
    return `<div class="record-row" style="background:${tint(type.id, index)}12">
      <strong>${type.title}</strong><strong class="red">${moneyText(typeSpent)}</strong>
    </div>`;
  }).join("");
  return `<div class="accordion">
      <button class="accordion-head" type="button" aria-expanded="false" onclick="toggleAccordion(this)">
      <strong>${new Date(year, month - 1, 1).toLocaleDateString("en-IN", { month: "short" })}</strong>
      <div class="amount-stack"><span>Income</span><strong class="green">${moneyText(income)}</strong></div>
      <div class="amount-stack"><span>Spent</span><strong class="red">${moneyText(spent)}</strong></div>
      <div class="amount-stack"><span>Left</span><strong class="${income - spent < 0 ? "red" : "green"}">${moneyText(income - spent)}</strong></div>
      <span class="accordion-chevron" aria-hidden="true">⌄</span>
    </button>
    <div class="child-list hidden">${children}</div>
  </div>`;
}

function renderInsights() {
  content.innerHTML = `<section class="insights-grid">
    <div class="panel chart-box"><h3>Monthly Income vs Spending</h3><div class="chart-frame"><canvas id="trendChart"></canvas></div></div>
    <div class="panel chart-box"><h3>Spending By Type</h3><div class="chart-frame"><canvas id="typeChart"></canvas></div></div>
  </section>`;
  const year = currentYear();
  const labels = Array.from({ length: 12 }, (_, i) => new Date(year, i, 1).toLocaleDateString("en-IN", { month: "short" }));
  const income = labels.map((_, i) => sumRows(state.incomes, "received_on", year, i + 1));
  const spent = labels.map((_, i) => sumRows(state.expenses, "spent_on", year, i + 1));
  state.charts.trend = new Chart($("trendChart"), {
    type: "bar",
    data: { labels, datasets: [{ label: "Income", data: income, backgroundColor: "#2dc95d" }, { label: "Spent", data: spent, backgroundColor: "#ff3f48" }] },
    options: { responsive: true, maintainAspectRatio: false, resizeDelay: 120 }
  });
  const data = monthData();
  const byType = TYPES.filter((type) => type.id !== "assets").map((type) => {
    const cats = state.categories.filter((cat) => cat.type === type.id);
    return cats.reduce((sum, cat) => sum + spentForCategory(cat, data.expenses), 0) / 100;
  });
  state.charts.type = new Chart($("typeChart"), {
    type: "doughnut",
    data: { labels: TYPES.filter((type) => type.id !== "assets").map((type) => type.title), datasets: [{ data: byType, backgroundColor: ["#4b93f1", "#a760e8", "#f0932f", "#e75d55", "#37ad66"] }] },
    options: { responsive: true, maintainAspectRatio: false, resizeDelay: 120 }
  });
}

function sumRows(rows, field, year, month) {
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return rows.filter((item) => item[field]?.startsWith(key)).reduce((sum, item) => sum + item.amount_cents, 0) / 100;
}

function renderBudget() {
  content.innerHTML = `<section class="panel">
    <div class="section-title">
      <h3>Budget Setup</h3>
      <button class="btn primary" onclick="openCategoryDialog()">Add Category</button>
    </div>
    <label style="margin-top:12px">Expected Monthly Income
      <input id="plannedIncome" inputmode="decimal" value="${((currentSetting()?.planned_income_cents || 0) / 100) || ""}">
    </label>
    <div class="grid" style="margin-top:12px">
      ${state.categories.map((cat, index) => `<div class="sheet-row" style="background:${tint(cat.type, index)}12">
        <strong>${cat.name}</strong>
        <span>${typeMeta(cat.type).title}</span>
        <strong class="blue">${moneyText(cat.monthly_budget_cents)}</strong>
        <span></span>
        <button class="btn secondary" onclick="openCategoryDialog('${cat.id}')">Edit</button>
      </div>`).join("")}
    </div>
  </section>`;
  $("plannedIncome").addEventListener("change", savePlannedIncome);
}

function renderSettings() {
  content.innerHTML = `<section class="panel">
    <h3>Settings</h3>
    <div class="grid" style="margin-top:12px">
      <div class="record-row"><div><strong>Account</strong><p class="small-muted">${state.user.email}</p></div><button class="btn secondary" onclick="signOut()">Sign Out</button></div>
      <div class="record-row"><div><strong>Sync</strong><p class="small-muted">Browser writes directly to Supabase. Use refresh if another device changed data.</p></div><button class="btn primary" onclick="manualRefresh()">Refresh Data</button></div>
      <div class="record-row"><div><strong>Defaults</strong><p class="small-muted">Add missing workbook categories for this user.</p></div><button class="btn secondary" onclick="seedAndRefresh()">Reset Categories</button></div>
      <div class="record-row"><div><strong>Backup</strong><p class="small-muted">Download the selected month in Excel-friendly CSV.</p></div><button class="btn secondary" onclick="exportCSV()">Export CSV</button></div>
    </div>
  </section>`;
}

async function savePlannedIncome() {
  const cents = Math.round(Number($("plannedIncome").value || 0) * 100);
  setSync("Saving monthly plan...", "busy");
  const { error } = await db.from("monthly_budget_settings").upsert({
    user_id: state.user.id,
    year: currentYear(),
    month: currentMonth(),
    planned_income_cents: cents,
    updated_at: new Date().toISOString()
  }, { onConflict: "user_id,year,month" });
  if (error) return syncFail(error);
  await manualRefresh(false);
}

function openExpenseDialog(id = null, categoryId = null) {
  const item = id ? state.expenses.find((row) => row.id === id) : null;
  const date = item?.spent_on || isoDate(state.selectedDate);
  const selectedCategory = item?.category_id || categoryId || "";
  $("dialogEyebrow").textContent = "Expense";
  $("dialogTitle").textContent = item ? "Edit Expense" : "New Expense";
  $("entryForm").dataset.mode = "expense";
  $("entryForm").dataset.id = id || "";
  $("dialogFields").innerHTML = `
    <label>Date<input id="fieldDate" type="date" value="${date}"></label>
    <label>Category<select id="fieldCategory"><option value="">Uncategorized</option>${state.categories.filter((cat) => cat.type !== "assets").map((cat) => `<option value="${cat.id}" ${cat.id === selectedCategory ? "selected" : ""}>${cat.name}</option>`).join("")}</select></label>
    <label>Description<input id="fieldTitle" value="${item?.title || item?.notes || ""}"></label>
    <label>Amount<input id="fieldAmount" inputmode="decimal" value="${item ? item.amount_cents / 100 : ""}"></label>`;
  $("deleteEntryBtn").classList.toggle("hidden", !item);
  $("entryDialog").showModal();
}

function openIncomeDialog(id = null) {
  const item = id ? state.incomes.find((row) => row.id === id) : null;
  $("dialogEyebrow").textContent = "Income";
  $("dialogTitle").textContent = item ? "Edit Income" : "New Income";
  $("entryForm").dataset.mode = "income";
  $("entryForm").dataset.id = id || "";
  $("dialogFields").innerHTML = `
    <label>Date<input id="fieldDate" type="date" value="${item?.received_on || isoDate(state.selectedDate)}"></label>
    <label>Source<input id="fieldTitle" value="${item?.source || "Salary"}"></label>
    <label>Amount<input id="fieldAmount" inputmode="decimal" value="${item ? item.amount_cents / 100 : ""}"></label>`;
  $("deleteEntryBtn").classList.toggle("hidden", !item);
  $("entryDialog").showModal();
}

function openCategoryDialog(id = null) {
  const item = id ? state.categories.find((row) => row.id === id) : null;
  $("dialogEyebrow").textContent = "Category";
  $("dialogTitle").textContent = item ? "Edit Category" : "New Category";
  $("entryForm").dataset.mode = "category";
  $("entryForm").dataset.id = id || "";
  $("dialogFields").innerHTML = `
    <label>Name<input id="fieldTitle" value="${item?.name || ""}"></label>
    <label>Type<select id="fieldType">${TYPES.map((type) => `<option value="${type.id}" ${item?.type === type.id ? "selected" : ""}>${type.title}</option>`).join("")}</select></label>
    <label>Monthly Budget<input id="fieldAmount" inputmode="decimal" value="${item ? item.monthly_budget_cents / 100 : ""}"></label>`;
  $("deleteEntryBtn").classList.toggle("hidden", !item);
  $("entryDialog").showModal();
}

async function saveDialog() {
  const mode = $("entryForm").dataset.mode;
  const id = $("entryForm").dataset.id;
  const amount = Math.round(Number($("fieldAmount")?.value || 0) * 100);
  setSync("Saving...", "busy");

  let result;
  if (mode === "expense") {
    const category = state.categories.find((cat) => cat.id === $("fieldCategory").value);
    const row = {
      id: id || crypto.randomUUID(),
      user_id: state.user.id,
      category_id: category?.id || null,
      category_name: category?.name || null,
      expense_type: category?.type || "variable",
      title: $("fieldTitle").value.trim() || category?.name || "Expense",
      notes: $("fieldTitle").value.trim(),
      amount_cents: amount,
      spent_on: $("fieldDate").value,
      updated_at: new Date().toISOString()
    };
    result = await db.from("expenses").upsert(row);
  } else if (mode === "income") {
    result = await db.from("income_entries").upsert({
      id: id || crypto.randomUUID(),
      user_id: state.user.id,
      source: $("fieldTitle").value.trim() || "Income",
      amount_cents: amount,
      received_on: $("fieldDate").value,
      updated_at: new Date().toISOString()
    });
  } else {
    result = await db.from("expense_categories").upsert({
      id: id || crypto.randomUUID(),
      user_id: state.user.id,
      name: $("fieldTitle").value.trim(),
      type: $("fieldType").value,
      monthly_budget_cents: amount,
      sort_order: id ? state.categories.find((cat) => cat.id === id)?.sort_order || 0 : state.categories.length,
      is_default: false,
      updated_at: new Date().toISOString()
    });
  }

  if (result.error) return syncFail(result.error);
  $("entryDialog").close();
  await manualRefresh(false);
}

async function deleteDialogRecord() {
  const mode = $("entryForm").dataset.mode;
  const id = $("entryForm").dataset.id;
  if (!id) return;
  const table = mode === "expense" ? "expenses" : mode === "income" ? "income_entries" : "expense_categories";
  setSync("Deleting...", "busy");
  if (mode === "category") {
    await db.from("expenses").update({ category_id: null, category_name: "Uncategorized", updated_at: new Date().toISOString() }).eq("category_id", id);
  }
  const { error } = await db.from(table).delete().eq("id", id);
  if (error) return syncFail(error);
  $("entryDialog").close();
  await manualRefresh(false);
}

async function manualRefresh(showMessage = true) {
  try {
    if (showMessage) setSync("Refreshing data...", "busy");
    await refreshData();
    render();
    setSync(`Synced ${new Date().toLocaleTimeString("en-IN")}`, "ok");
  } catch (error) {
    syncFail(error);
  }
}

async function seedAndRefresh() {
  setSync("Restoring defaults...", "busy");
  await seedDefaultCategories();
  await manualRefresh(false);
}

async function signOut() {
  await db.auth.signOut();
  state.user = null;
  showAuth();
}

function syncFail(error) {
  setSync(friendlyError(error), "fail");
  showToast(friendlyError(error));
}

function moveMonth(delta) {
  state.selectedDate = new Date(state.selectedDate.getFullYear(), state.selectedDate.getMonth() + delta, 1);
  render();
}

function toggleAccordion(button) {
  const accordion = button.closest(".accordion");
  const child = accordion.querySelector(".child-list");
  child?.classList.toggle("hidden");
  const isExpanded = !child?.classList.contains("hidden");
  accordion.classList.toggle("expanded", isExpanded);
  const trigger = button.classList.contains("accordion-head") ? button : accordion.querySelector(".collapse-toggle");
  trigger?.setAttribute("aria-expanded", String(isExpanded));
  updateAccordionTrigger(accordion, isExpanded);
}

function updateAccordionTrigger(accordion, isExpanded) {
  const trigger = accordion.querySelector(".collapse-toggle");
  if (!trigger) return;
  const label = trigger.querySelector(".collapse-label");
  if (label) label.textContent = isExpanded ? "Hide" : "Details";
  trigger.title = isExpanded ? "Hide entries" : "Show entries";
}

function toggleAllAccordions(containerId, buttonId) {
  const rows = Array.from(document.querySelectorAll(`#${containerId} .child-list`));
  const shouldExpand = rows.some((row) => row.classList.contains("hidden"));
  rows.forEach((row) => row.classList.toggle("hidden", !shouldExpand));
  document.querySelectorAll(`#${containerId} .accordion`).forEach((row) => {
    row.classList.toggle("expanded", shouldExpand);
    row.querySelector(".accordion-head, .collapse-toggle")?.setAttribute("aria-expanded", String(shouldExpand));
    updateAccordionTrigger(row, shouldExpand);
  });
  $(buttonId).textContent = shouldExpand ? "Collapse All" : "Expand All";
}

function destroyCharts() {
  Object.values(state.charts).forEach((chart) => chart?.destroy());
  state.charts = {};
}

function csvEscape(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function exportCSV() {
  const data = monthData();
  const rows = [
    ["Expense Tracker Export"],
    ["Month", $("monthLabel").textContent],
    [],
    ["Income"],
    ["Date", "Source", "Amount"],
    ...data.incomes.map((item) => [item.received_on, item.source, item.amount_cents / 100]),
    [],
    ["Expenses"],
    ["Date", "Type", "Category", "Description", "Amount"],
    ...data.expenses.map((item) => [item.spent_on, item.expense_type, item.category_name || "Uncategorized", item.title || item.notes, item.amount_cents / 100])
  ];
  const blob = new Blob([rows.map((row) => row.map(csvEscape).join(",")).join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ExpenseTracker-${monthKey()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

window.openExpenseDialog = openExpenseDialog;
window.openIncomeDialog = openIncomeDialog;
window.openCategoryDialog = openCategoryDialog;
window.toggleAccordion = toggleAccordion;
window.exportCSV = exportCSV;
window.signOut = signOut;
window.manualRefresh = manualRefresh;
window.seedAndRefresh = seedAndRefresh;

init().catch((error) => {
  console.error(error);
  syncFail(error);
});
