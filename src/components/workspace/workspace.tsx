"use client";

import { useEffect, useState } from "react";
import { useFinance } from "@/components/finance/finance-provider";
import { LuxuryButton } from "@/components/luxury/luxury-button";
import { ThemePicker } from "@/components/luxury/theme-picker";
import type {
  AIChatMessage,
  AIInsightResponse,
} from "@/lib/ai/types";
import type {
  ExpenseRow,
  ExpenseType,
  FinanceSnapshot,
  IncomeRow,
  PendingConflict,
  SyncConflict,
} from "@/lib/sync/types";
import styles from "@/app/page.module.css";

const destinations = [
  "Summary",
  "Sheet",
  "Records",
  "Year",
  "Insights",
  "Budget",
  "Settings",
];
const destinationIcons = ["◔", "▦", "☷", "▥", "⌁", "◒", "⚙"];
const mobileDestinations = ["Summary", "Sheet", "Records", "Insights"];
const mobileMoreDestinations = ["Year", "Budget", "Settings"];

function readStoredAIConversation(key: string): AIChatMessage[] {
  if (typeof window === "undefined" || !key) return [];
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is AIChatMessage =>
            item
            && (item.role === "user" || item.role === "assistant")
            && typeof item.content === "string",
        ).slice(-24)
      : [];
  } catch {
    return [];
  }
}

function FormattedAIMessage({ content }: { content: string }) {
  const inline = (text: string) =>
    text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
      part.startsWith("**") && part.endsWith("**")
        ? <strong key={index}>{part.slice(2, -2)}</strong>
        : part,
    );

  return (
    <div className={styles.aiMessageBody}>
      {content.split("\n").map((line, index) => {
        const heading = line.match(/^#{1,3}\s+(.+)$/);
        const bullet = line.match(/^\s*[-*]\s+(.+)$/);
        const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
        if (heading) return <h3 key={index}>{inline(heading[1])}</h3>;
        if (bullet) return <div className={styles.aiBullet} key={index}><span>•</span><p>{inline(bullet[1])}</p></div>;
        if (numbered) return <div className={styles.aiBullet} key={index}><span>{numbered[1]}.</span><p>{inline(numbered[2])}</p></div>;
        if (!line.trim()) return <div className={styles.aiMessageGap} key={index} />;
        return <p key={index}>{inline(line)}</p>;
      })}
    </div>
  );
}

type MonthPreview = {
  income: number;
  budget: number;
  spent: number;
  planned: number;
  categories: SheetCategory[];
  expenses: ExpenseRow[];
  incomes: IncomeRow[];
};

function budgetForMonth(
  category: FinanceSnapshot["categories"][number],
  monthPrefix: string,
) {
  const effectiveDate = `${monthPrefix}-01`;
  return [...(category.budget_versions ?? [])]
    .filter((version) => version.effective_from <= effectiveDate)
    .sort((left, right) => left.effective_from.localeCompare(right.effective_from))
    .at(-1)?.budget_cents ?? Number(category.monthly_budget_cents || 0);
}

function monthDataFromSnapshot(
  snapshot: FinanceSnapshot,
  month: Date,
): MonthPreview {
  const prefix = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  const expenses = snapshot.expenses.filter((row) =>
    row.spent_on.startsWith(prefix),
  );
  const incomes = snapshot.incomes.filter((row) =>
    row.received_on.startsWith(prefix),
  );
  const categories: SheetCategory[] = snapshot.categories.map((category) => {
    const records = expenses.filter(
      (expense) =>
        expense.category_id === category.id ||
        expense.category_name === category.name,
    );
    return {
      id: category.id,
      name: category.name,
      type: category.type,
      budget: budgetForMonth(category, prefix) / 100,
      actual:
        records.reduce(
          (sum, expense) => sum + Number(expense.amount_cents || 0),
          0,
        ) / 100,
      records: records.map((expense) => ({
        id: expense.id,
        date: expense.spent_on,
        description: expense.title || expense.notes || category.name,
        amount: Number(expense.amount_cents || 0) / 100,
      })),
    };
  });
  const uncategorized = expenses.filter((expense) => !expense.category_id);
  for (const type of [
    "regular",
    "irregular",
    "variable",
    "obligations",
    "savings",
    "assets",
  ]) {
    const records = uncategorized.filter(
      (expense) => (expense.expense_type || "variable") === type,
    );
    if (!records.length) continue;
    categories.unshift({
      id: "",
      name: "Uncategorized",
      type,
      budget: 0,
      actual:
        records.reduce(
          (sum, expense) => sum + Number(expense.amount_cents || 0),
          0,
        ) / 100,
      records: records.map((expense) => ({
        id: expense.id,
        date: expense.spent_on,
        description: expense.title || expense.notes || "Uncategorized expense",
        amount: Number(expense.amount_cents || 0) / 100,
      })),
    });
  }
  const plan = snapshot.plans.find(
    (row) =>
      row.year === month.getFullYear() && row.month === month.getMonth() + 1,
  );
  return {
    income:
      incomes.reduce(
        (sum, income) => sum + Number(income.amount_cents || 0),
        0,
      ) / 100,
    budget:
      snapshot.categories
        .filter((category) => category.type !== "assets")
        .reduce(
          (sum, category) =>
            sum + budgetForMonth(category, prefix),
          0,
        ) / 100,
    spent:
      expenses.reduce(
        (sum, expense) => sum + Number(expense.amount_cents || 0),
        0,
      ) / 100,
    planned: Number(plan?.planned_income_cents || 0) / 100,
    categories,
    expenses,
    incomes,
  };
}

export default function Home() {
  const finance = useFinance();
  const [destination, setDestination] = useState("Summary");
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [entryKind, setEntryKind] = useState<"expense" | "income" | null>(null);
  const [entryMode, setEntryMode] = useState<"add" | "edit">("add");
  const [entryID, setEntryID] = useState<string | null>(null);
  const [entryCategoryID, setEntryCategoryID] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const monthLabel = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
  }).format(month);
  const monthData = monthDataFromSnapshot(finance.snapshot, month);
  const position = monthData.income - monthData.spent;
  const budgetedSpend = monthData.categories
    .filter((category) => category.type !== "assets")
    .reduce((sum, category) => sum + category.actual, 0);
  const budgetRemaining = monthData.budget - budgetedSpend;
  const budgetUsage =
    monthData.budget > 0
      ? Math.round((budgetedSpend / monthData.budget) * 100)
      : null;
  const isYearView = destination === "Year";
  const showsPeriod = destination !== "Settings";
  const connectionState = finance.syncing
    ? "retrying"
    : finance.error || !finance.online
      ? "paused"
      : "ready";

  function moveMonth(offset: number) {
    setMonth((current) => {
      const next = new Date(current);
      next.setMonth(next.getMonth() + offset);
      return next;
    });
  }

  function selectDestination(nextDestination: string) {
    setDestination(nextDestination);
    setMobileMoreOpen(false);
    setAnnouncement(`${nextDestination} selected.`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function retryConnection() {
    void finance.refresh();
  }

  async function updateExpenseAmount(id: string, amount: number) {
    const expense = finance.snapshot.expenses.find((row) => row.id === id);
    if (!expense) return false;
    return finance.saveExpense({
      id,
      categoryId: expense.category_id,
      title:
        expense.title ||
        expense.notes ||
        expense.category_name ||
        "Expense",
      amount,
      date: expense.spent_on,
    });
  }

  async function updateIncomeAmount(id: string, amount: number) {
    const income = finance.snapshot.incomes.find((row) => row.id === id);
    if (!income) return false;
    return finance.saveIncome({
      id,
      source: income.source || "Income",
      amount,
      date: income.received_on,
    });
  }

  function openEntry(
    kind: "expense" | "income",
    mode: "add" | "edit" = "add",
    id: string | null = null,
    categoryID: string | null = null,
  ) {
    setEntryMode(mode);
    setEntryID(id);
    setEntryCategoryID(categoryID);
    setEntryKind(kind);
  }

  if (finance.booting) return <LoadingScreen />;
  if (!finance.user) return <AuthScreen />;

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>M</span>
          <div>
            <strong>Montaire</strong>
            <small>Private Wealth Intelligence</small>
          </div>
        </div>
        <nav className={styles.navigation} aria-label="Primary">
          {destinations.map((item, index) => (
              <button
                className={
                  destination === item ? styles.activeNavigation : undefined
                }
                key={item}
                type="button"
                aria-current={destination === item ? "page" : undefined}
                onClick={() => selectDestination(item)}
              >
                <span aria-hidden="true">{destinationIcons[index]}</span>
                {item}
              </button>
            ))}
        </nav>
        <div className={styles.privateStatus}>
          <span data-offline={!finance.online || undefined} />
          {finance.status}
        </div>
      </aside>

      <main className={styles.main}>
        {finance.pendingConflict && (
          <ConflictBanner
            pending={finance.pendingConflict}
            onChoose={finance.chooseConflict}
          />
        )}
        {finance.error && (
          <div className={styles.globalError} role="alert">
            <strong>Sync paused</strong>
            <span>{finance.error}</span>
            <LuxuryButton variant="quiet" onClick={() => void finance.refresh()}>
              Try again
            </LuxuryButton>
          </div>
        )}
        <header className={styles.topbar}>
          <div>
            <p className="eyebrow">Private finance workspace</p>
            <h1>{destination === "Summary" ? "Good morning" : destination}</h1>
          </div>
          <div className={styles.toolbar}>
            {showsPeriod && (
              <div className={styles.periodControl}>
                <button
                  className="iconButton"
                  type="button"
                  aria-label={isYearView ? "Previous year" : "Previous month"}
                  onClick={() => moveMonth(isYearView ? -12 : -1)}
                >
                  ‹
                </button>
                <strong>{isYearView ? month.getFullYear() : monthLabel}</strong>
                <button
                  className="iconButton"
                  type="button"
                  aria-label={isYearView ? "Next year" : "Next month"}
                  onClick={() => moveMonth(isYearView ? 12 : 1)}
                >
                  ›
                </button>
              </div>
            )}
            {destination !== "Settings" && destination !== "Year" && (
              <div className={styles.desktopEntryActions}>
                <LuxuryButton
                  variant="secondary"
                  onClick={() => openEntry("expense")}
                >
                  Add expense
                </LuxuryButton>
                <LuxuryButton onClick={() => openEntry("income")}>
                  Add income
                </LuxuryButton>
              </div>
            )}
          </div>
        </header>

        {destination === "Sheet" ? (
          <SheetView
            onAdd={(categoryID) =>
              openEntry("expense", "add", null, categoryID)
            }
            onEdit={(id) => openEntry("expense", "edit", id)}
            onUpdateAmount={updateExpenseAmount}
            onDelete={(id) => finance.deleteEntity("expense", id)}
            data={monthData}
          />
        ) : destination === "Records" ? (
          <RecordsView
            onEdit={(kind, id) => openEntry(kind, "edit", id)}
            onUpdateAmount={(kind, id, amount) =>
              kind === "income"
                ? updateIncomeAmount(id, amount)
                : updateExpenseAmount(id, amount)
            }
            onDelete={(kind, id) => finance.deleteEntity(kind, id)}
            data={monthData}
          />
        ) : destination === "Year" ? (
          <YearView year={month.getFullYear()} snapshot={finance.snapshot} />
        ) : destination === "Insights" ? (
          <InsightsView
            key={`${month.getFullYear()}-${month.getMonth() + 1}`}
            data={monthData}
            monthLabel={monthLabel}
            selectedMonth={`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`}
          />
        ) : destination === "Budget" ? (
          <BudgetView
            key={`${monthLabel}-${finance.snapshot.highWater}`}
            data={monthData}
            month={month}
            monthLabel={monthLabel}
            syncing={finance.syncing}
            onSaveCategory={finance.saveCategory}
            onSaveCategories={finance.saveCategoryBudgets}
            onSavePlan={finance.savePlannedIncome}
            onDeleteCategory={(id) => finance.deleteEntity("category", id)}
          />
        ) : destination === "Settings" ? (
          <SettingsView
            data={monthData}
            monthLabel={monthLabel}
            onAnnounce={setAnnouncement}
          />
        ) : (
          <>
        <section className={styles.hero}>
          <div>
            <p className="eyebrow">Available this month</p>
            <p className={styles.heroAmount}>{money.format(position)}</p>
            <p className={styles.heroCopy}>
              {monthData.spent === 0
                ? "No confirmed activity is recorded for this month."
                : position >= 0
                  ? "Your position remains composed after this month’s commitments."
                  : "Recorded commitments currently exceed confirmed income."}
            </p>
          </div>
          <div className={styles.heroStatus}>
            <span
              className={styles.statusOrb}
              data-tone={
                budgetUsage === null
                  ? "neutral"
                  : budgetRemaining < 0
                    ? "negative"
                    : budgetUsage >= 90
                      ? "warning"
                      : "positive"
              }
            >
              {budgetUsage === null ? "–" : budgetRemaining < 0 ? "!" : "✓"}
            </span>
            <div>
              <small>Budget pulse</small>
              <strong>
                {budgetUsage === null
                  ? "No budget configured"
                  : budgetRemaining < 0
                    ? `${money.format(Math.abs(budgetRemaining))} over budget`
                    : `${money.format(budgetRemaining)} remaining`}
              </strong>
              <span>
                {budgetUsage === null
                  ? `Add a budget for ${monthLabel} to track progress`
                  : `${budgetUsage}% of ${monthLabel}'s budget used`}
              </span>
            </div>
          </div>
        </section>

        <section className={styles.metrics} aria-label="Monthly overview">
          <Metric label="Income" value={money.format(monthData.income)} tone="positive" />
          <Metric label="Budget" value={money.format(monthData.budget)} tone="primary" />
          <Metric label="Committed" value={money.format(monthData.spent)} tone="negative" />
          <Metric
            label="Position"
            value={money.format(position)}
            tone={position < 0 ? "negative" : "positive"}
          />
        </section>

        <div className={styles.columns}>
          <section className="luxuryCard">
            <div className={styles.sectionHeading}>
              <div>
                <p className="eyebrow">Portfolio rhythm</p>
                <h2>Monthly commitments</h2>
              </div>
              <LuxuryButton
                variant="quiet"
                onClick={() => selectDestination("Sheet")}
              >
                View sheet
              </LuxuryButton>
            </div>
            <div className={styles.commitments}>
              {monthData.categories.slice(0, 3).map((category) => (
                <Commitment
                  key={category.name}
                  name={category.name}
                  meta={category.actual > 0 ? category.type : "No activity"}
                  value={money.format(category.actual)}
                  progress={
                    category.budget > 0
                      ? Math.min(100, Math.round((category.actual / category.budget) * 100))
                      : 0
                  }
                />
              ))}
            </div>
          </section>

          <section className="luxuryCard">
            <div className={styles.sectionHeading}>
              <div>
                <p className="eyebrow">Monthly activity</p>
                <h2>{monthLabel} records</h2>
              </div>
            </div>
            <div className={styles.activitySummary}>
              <div>
                <strong>{monthData.expenses.length}</strong>
                <span>Expenses</span>
              </div>
              <div>
                <strong>{monthData.incomes.length}</strong>
                <span>Income entries</span>
              </div>
              <div>
                <strong>
                  {monthData.categories.filter((category) => category.actual > 0).length}
                </strong>
                <span>Active categories</span>
              </div>
            </div>
            <p className={styles.supporting}>
              {monthData.expenses.length || monthData.incomes.length
                ? "Included in your confirmed totals."
                : `No activity has been recorded for ${monthLabel}.`}
            </p>
          </section>
        </div>

        {connectionState !== "ready" && (
        <section className={styles.feedbackGrid} aria-label="Connection status">
          <div
            className={styles.notice}
            data-state={connectionState}
            aria-live="polite"
          >
            <span>!</span>
            <div>
              <strong>
                {connectionState === "retrying"
                  ? "Reconnecting securely"
                  : "Connection paused"}
              </strong>
              <p>
                {connectionState === "retrying"
                  ? "Your confirmed information remains available."
                  : "Your confirmed information remains unchanged."}
              </p>
            </div>
            <LuxuryButton
              variant="quiet"
              disabled={connectionState === "retrying"}
              onClick={retryConnection}
            >
              {connectionState === "retrying" ? "Trying…" : "Try again"}
            </LuxuryButton>
          </div>
        </section>
        )}
          </>
        )}
      </main>
      {destination !== "Settings" && destination !== "Year" && (
        <div className={styles.mobileQuickActions} aria-label="Quick entry">
          <button type="button" onClick={() => openEntry("expense")}>
            <span aria-hidden="true">↑</span>
            Expense
          </button>
          <button type="button" onClick={() => openEntry("income")}>
            <span aria-hidden="true">↓</span>
            Income
          </button>
        </div>
      )}
      <nav className={styles.mobileNavigation} aria-label="Mobile primary">
        {mobileDestinations.map((item) => {
          const index = destinations.indexOf(item);
          return (
            <button
              className={
                destination === item ? styles.activeMobileNavigation : undefined
              }
              key={item}
              type="button"
              aria-current={destination === item ? "page" : undefined}
              onClick={() => selectDestination(item)}
            >
              <span aria-hidden="true">{destinationIcons[index]}</span>
              <small>{item}</small>
            </button>
          );
        })}
        <button
          className={
            mobileMoreDestinations.includes(destination)
              ? styles.activeMobileNavigation
              : undefined
          }
          type="button"
          aria-expanded={mobileMoreOpen}
          aria-controls="mobile-more-menu"
          onClick={() => setMobileMoreOpen((current) => !current)}
        >
          <span aria-hidden="true">•••</span>
          <small>More</small>
        </button>
      </nav>
      {mobileMoreOpen && (
        <div
          className={styles.mobileMoreBackdrop}
          role="presentation"
          onMouseDown={() => setMobileMoreOpen(false)}
        >
          <section
            className={styles.mobileMoreSheet}
            id="mobile-more-menu"
            aria-label="More destinations"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div>
              <span />
              <strong>More</strong>
              <button
                type="button"
                aria-label="Close more menu"
                onClick={() => setMobileMoreOpen(false)}
              >
                ×
              </button>
            </div>
            {mobileMoreDestinations.map((item) => {
              const index = destinations.indexOf(item);
              return (
                <button
                  key={item}
                  type="button"
                  aria-current={destination === item ? "page" : undefined}
                  onClick={() => selectDestination(item)}
                >
                  <span aria-hidden="true">{destinationIcons[index]}</span>
                  <strong>{item}</strong>
                  <small>›</small>
                </button>
              );
            })}
          </section>
        </div>
      )}
      <p className={styles.srAnnouncement} aria-live="polite">
        {announcement}
      </p>
      {entryKind && (
        <EntryDialog
          kind={entryKind}
          mode={entryMode}
          recordID={entryID}
          initialCategoryID={entryCategoryID}
          month={month}
          snapshot={finance.snapshot}
          onClose={() => setEntryKind(null)}
          onSaveExpense={finance.saveExpense}
          onSaveIncome={finance.saveIncome}
          onDelete={finance.deleteEntity}
        />
      )}
    </div>
  );
}

type SheetCategory = {
  id: string;
  name: string;
  type: string;
  budget: number;
  actual: number;
  records: Array<{
    id: string;
    date: string;
    description: string;
    amount: number;
  }>;
};

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function parseRupeesInput(value: string): number {
  return Number(value.replace(/[^\d]/g, "")) || 0;
}

function formatRupeesInput(value: string | number): string {
  const numericValue =
    typeof value === "number" ? value : parseRupeesInput(value);
  return numericValue ? numericValue.toLocaleString("en-IN") : "";
}

function formatRecordDate(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
  }).format(new Date(`${value}T00:00:00`));
}

function downloadFile(filename: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function downloadJSON(filename: string, value: unknown) {
  downloadFile(filename, JSON.stringify(value, null, 2), "application/json");
}

function csvCell(value: string | number): string {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function exportMonthCSV(data: MonthPreview, monthLabel: string) {
  const rows: Array<Array<string | number>> = [
    ["Expense Tracker Export"],
    ["Month", monthLabel],
    [],
    ["Income"],
    ["Date", "Source", "Amount"],
    ...data.incomes.map((row) => [
      row.received_on,
      row.source,
      Number(row.amount_cents || 0) / 100,
    ]),
    [],
    ["Expenses"],
    ["Date", "Type", "Category", "Description", "Amount"],
    ...data.expenses.map((row) => [
      row.spent_on,
      row.expense_type,
      row.category_name || "Uncategorized",
      row.title || row.notes || "Expense",
      Number(row.amount_cents || 0) / 100,
    ]),
  ];
  downloadFile(
    `ExpenseTracker-${monthLabel.replace(" ", "-")}.csv`,
    rows.map((row) => row.map(csvCell).join(",")).join("\n"),
    "text/csv;charset=utf-8",
  );
}

function SheetView({
  onAdd,
  onEdit,
  onUpdateAmount,
  onDelete,
  data,
}: {
  onAdd: (categoryID?: string) => void;
  onEdit: (id: string) => void;
  onUpdateAmount: (id: string, amount: number) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  data: MonthPreview;
}) {
  const [selectedType, setSelectedType] = useState("regular");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const types = [
    ["regular", "Regular"],
    ["irregular", "Irregular"],
    ["variable", "Variable"],
    ["obligations", "Obligations"],
    ["savings", "Savings"],
    ["assets", "Assets"],
  ] as const;
  const visibleCategories = data.categories.filter(
    (category) => category.type === selectedType,
  );
  const budgetedSpend = data.categories
    .filter((category) => category.type !== "assets")
    .reduce((sum, category) => sum + category.actual, 0);
  const budgetRemaining = data.budget - budgetedSpend;

  return (
    <div className={styles.sheetView}>
      <section className={styles.sheetMetrics} aria-label="Sheet totals">
        <Metric label="Income" value={money.format(data.income)} tone="positive" />
        <Metric label="Budget" value={money.format(data.budget)} tone="primary" />
        <Metric label="Spent" value={money.format(data.spent)} tone="negative" />
        <Metric
          label="Budget remaining"
          value={money.format(budgetRemaining)}
          tone={budgetRemaining < 0 ? "negative" : "positive"}
        />
      </section>

      <section className={styles.sheetCommandBar}>
        <div className={styles.typeTabs} role="tablist" aria-label="Spending type">
          {types.map(([type, title]) => (
            <button
              key={type}
              type="button"
              role="tab"
              aria-selected={selectedType === type}
              className={selectedType === type ? styles.activeType : undefined}
              onClick={() => {
                setSelectedType(type);
                setExpanded(new Set());
              }}
            >
              <span aria-hidden="true">{selectedType === type ? "✓" : "○"}</span>
              {title}
            </button>
          ))}
        </div>
        <LuxuryButton
          variant="secondary"
          onClick={() =>
            setExpanded((current) =>
              current.size === visibleCategories.length
                ? new Set()
                : new Set(visibleCategories.map((category) => category.name)),
            )
          }
        >
          {expanded.size === visibleCategories.length && visibleCategories.length > 0
            ? "Collapse all"
            : "Expand all"}
        </LuxuryButton>
      </section>

      <section className={styles.sheetTable} aria-label={`${selectedType} categories`}>
        <div className={styles.tableHeader}>
          <span aria-hidden="true" />
          <span>Category</span>
          <span>Budget</span>
          <span>Actual</span>
          <span>Left</span>
          <span aria-hidden="true" />
        </div>
        {visibleCategories.length ? (
          visibleCategories.map((category) => (
            <SheetCategoryRow
              key={category.name}
              category={category}
              expanded={expanded.has(category.name)}
              onToggle={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(category.name)) next.delete(category.name);
                  else next.add(category.name);
                  return next;
                })
              }
              onAdd={() => onAdd(category.id || undefined)}
              onEdit={onEdit}
              onUpdateAmount={onUpdateAmount}
              onDelete={onDelete}
            />
          ))
        ) : (
          <div className={styles.emptySheet}>
            <span>◇</span>
            <strong>No {selectedType} categories yet</strong>
            <p>Your confirmed records remain unchanged.</p>
            <LuxuryButton variant="secondary" onClick={() => onAdd()}>
              Add expense
            </LuxuryButton>
          </div>
        )}
      </section>
    </div>
  );
}

function SheetCategoryRow({
  category,
  expanded,
  onToggle,
  onAdd,
  onEdit,
  onUpdateAmount,
  onDelete,
}: {
  category: SheetCategory;
  expanded: boolean;
  onToggle: () => void;
  onAdd: () => void;
  onEdit: (id: string) => void;
  onUpdateAmount: (id: string, amount: number) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const left = category.budget - category.actual;

  return (
    <article className={styles.categoryCard}>
      <div className={styles.categorySummary}>
        <button
          type="button"
          className={styles.disclosure}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${category.name}`}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {expanded ? "⌄" : "›"}
        </button>
        <div className={styles.categoryName}>
          <strong>{category.name}</strong>
          <small>
            {category.records.length
              ? `${category.records.length} record${category.records.length === 1 ? "" : "s"}`
              : category.type}
          </small>
        </div>
        <SheetAmount label="Budget" value={category.budget} tone="primary" />
        <SheetAmount label="Actual" value={category.actual} tone="negative" />
        <SheetAmount
          label="Left"
          value={left}
          tone={left < 0 ? "negative" : "positive"}
        />
        <LuxuryButton
          variant="quiet"
          className={styles.sheetAddButton}
          aria-label={`Add expense to ${category.name}`}
          title={`Add expense to ${category.name}`}
          onClick={onAdd}
        >
          <span aria-hidden="true">＋</span>
        </LuxuryButton>
      </div>
      {expanded && (
        <div className={styles.recordList}>
          {category.records.length ? (
            category.records.map((record) => (
              <SheetRecordRow
                key={`${record.id}-${record.amount}`}
                record={record}
                onEdit={() => onEdit(record.id)}
                onUpdateAmount={(amount) => onUpdateAmount(record.id, amount)}
                onDelete={() => onDelete(record.id)}
              />
            ))
          ) : (
            <p>No spending recorded for this category.</p>
          )}
        </div>
      )}
    </article>
  );
}

function SheetRecordRow({
  record,
  onEdit,
  onUpdateAmount,
  onDelete,
}: {
  record: SheetCategory["records"][number];
  onEdit: () => void;
  onUpdateAmount: (amount: number) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}) {
  const [amount, setAmount] = useState(String(record.amount));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  async function saveAmount(value: string) {
    const numericAmount = Number(value);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setAmount(String(record.amount));
      setStatus("Enter an amount greater than zero.");
      return;
    }
    if (numericAmount === record.amount) return;
    setSaving(true);
    setStatus("Saving…");
    const saved = await onUpdateAmount(numericAmount);
    setSaving(false);
    if (saved) {
      setAmount(String(numericAmount));
      setStatus("Saved");
    } else {
      setAmount(String(record.amount));
      setStatus("Amount was not saved.");
    }
  }

  async function remove() {
    if (!window.confirm(`Delete “${record.description}” permanently?`)) return;
    setSaving(true);
    setStatus("Deleting…");
    const deleted = await onDelete();
    setSaving(false);
    if (!deleted) setStatus("Record was not deleted.");
  }

  return (
    <div className={styles.recordRow}>
      <div className={styles.recordIdentity}>
        <strong>{record.description}</strong>
        <span>{formatRecordDate(record.date)}</span>
      </div>
      <div className={styles.recordControls}>
        <label className={styles.inlineAmountField}>
          <span aria-hidden="true">₹</span>
          <input
            aria-label={`Amount for ${record.description}`}
            disabled={saving}
            inputMode="decimal"
            min="0.01"
            step="0.01"
            type="number"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setStatus("");
            }}
            onBlur={(event) => void saveAmount(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                event.currentTarget.value = String(record.amount);
                setAmount(String(record.amount));
                setStatus("");
                event.currentTarget.blur();
              }
            }}
          />
        </label>
        <div className={styles.recordActions}>
          <button
            type="button"
            className={styles.recordIconButton}
            aria-label={`Edit details for ${record.description}`}
            title="Edit date, category, or description"
            disabled={saving}
            onClick={onEdit}
          >
            <span aria-hidden="true">✎</span>
          </button>
          <button
            type="button"
            className={styles.recordDeleteButton}
            aria-label={`Delete ${record.description}`}
            title="Delete record"
            disabled={saving}
            onClick={() => void remove()}
          >
            <span aria-hidden="true">🗑︎</span>
          </button>
        </div>
      </div>
      {status && (
        <small className={styles.recordInlineStatus} aria-live="polite">
          {status}
        </small>
      )}
    </div>
  );
}

function SheetAmount({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "positive" | "negative" | "primary";
}) {
  return (
    <div className={styles.sheetAmount} data-tone={tone}>
      <small>{label}</small>
      <strong>{value === 0 ? "–" : money.format(value)}</strong>
    </div>
  );
}

function RecordsView({
  onEdit,
  onUpdateAmount,
  onDelete,
  data,
}: {
  onEdit: (kind: "expense" | "income", id: string) => void;
  onUpdateAmount: (
    kind: "expense" | "income",
    id: string,
    amount: number,
  ) => Promise<boolean>;
  onDelete: (kind: "expense" | "income", id: string) => Promise<boolean>;
  data: MonthPreview;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("All");
  const monthlyRecords = [
    ...data.expenses.map((record) => ({
      id: record.id,
      date: record.spent_on,
      description: record.title || record.notes || "Expense",
      category: record.category_name || "Needs review",
      type: "Expense" as const,
      amount: Number(record.amount_cents || 0) / 100,
    })),
    ...data.incomes.map((record) => ({
      id: record.id,
      date: record.received_on,
      description: record.source || "Income",
      category: "Income",
      type: "Income" as const,
      amount: Number(record.amount_cents || 0) / 100,
    })),
  ];
  const filtered = monthlyRecords.filter(
    (record) =>
      (kind === "All" || record.type === kind) &&
      `${record.description} ${record.category}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );

  return (
    <div className={styles.destinationStack}>
      <section className={styles.recordsCommand}>
        <label className={styles.searchField}>
          <span aria-hidden="true">⌕</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search records or categories"
            aria-label="Search records or categories"
          />
        </label>
        <div className={styles.segmented}>
          {["All", "Expense", "Income"].map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={kind === item}
              onClick={() => setKind(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </section>
      <section className={styles.recordsCard} aria-label="Financial records">
        <div className={styles.recordsHeader}>
          <span>Date</span><span>Description</span><span>Category</span><span>Amount</span><span />
        </div>
        {filtered.map((record) => {
          const recordKind = record.type === "Income" ? "income" : "expense";
          return (
            <RecordsRecordRow
              key={`${record.type}-${record.id}-${record.amount}`}
              record={record}
              onEdit={() => onEdit(recordKind, record.id)}
              onUpdateAmount={(amount) =>
                onUpdateAmount(recordKind, record.id, amount)
              }
              onDelete={() => onDelete(recordKind, record.id)}
            />
          );
        })}
        {!filtered.length && (
          <div className={styles.inlineEmpty}>No records match this search.</div>
        )}
      </section>
    </div>
  );
}

function RecordsRecordRow({
  record,
  onEdit,
  onUpdateAmount,
  onDelete,
}: {
  record: {
    date: string;
    description: string;
    category: string;
    type: "Expense" | "Income";
    amount: number;
  };
  onEdit: () => void;
  onUpdateAmount: (amount: number) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}) {
  const [amount, setAmount] = useState(String(record.amount));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function saveAmount() {
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setAmount(String(record.amount));
      setStatus("Enter an amount greater than zero.");
      return;
    }
    if (numericAmount === record.amount) return;
    setBusy(true);
    const saved = await onUpdateAmount(numericAmount);
    setBusy(false);
    setStatus(saved ? "Saved" : "Amount was not saved.");
    if (!saved) setAmount(String(record.amount));
  }

  async function remove() {
    if (!window.confirm(`Delete “${record.description}” permanently?`)) return;
    setBusy(true);
    const deleted = await onDelete();
    setBusy(false);
    if (!deleted) setStatus("Record was not deleted.");
  }

  return (
    <div className={styles.recordsRow}>
      <span>{formatRecordDate(record.date)}</span>
      <strong>{record.description}</strong>
      <span className={record.category === "Needs review" ? styles.needsReview : undefined}>
        {record.category}
      </span>
      <label className={styles.recordsAmountField} data-income={record.type === "Income"}>
        <span aria-hidden="true">{record.type === "Income" ? "+" : "−"}₹</span>
        <input
          aria-label={`Amount for ${record.description}`}
          disabled={busy}
          inputMode="decimal"
          min="0.01"
          step="0.01"
          type="number"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            setStatus("");
          }}
          onBlur={() => void saveAmount()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              setAmount(String(record.amount));
              setStatus("");
              event.currentTarget.blur();
            }
          }}
        />
      </label>
      <div className={styles.recordsActions}>
        <button
          type="button"
          className={styles.recordIconButton}
          aria-label={`Edit details for ${record.description}`}
          title="Edit details"
          disabled={busy}
          onClick={onEdit}
        >
          <span aria-hidden="true">✎</span>
        </button>
        <button
          type="button"
          className={styles.recordDeleteButton}
          aria-label={`Delete ${record.description}`}
          title="Delete record"
          disabled={busy}
          onClick={() => void remove()}
        >
          <span aria-hidden="true">🗑︎</span>
        </button>
      </div>
      {status && <small className={styles.recordsStatus}>{status}</small>}
    </div>
  );
}

function YearView({
  year,
  snapshot,
}: {
  year: number;
  snapshot: FinanceSnapshot;
}) {
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, monthIndex) => {
    const prefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    const income =
      snapshot.incomes
        .filter((row) => row.received_on.startsWith(prefix))
        .reduce((sum, row) => sum + Number(row.amount_cents || 0), 0) / 100;
    const spend =
      snapshot.expenses
        .filter((row) => row.spent_on.startsWith(prefix))
        .reduce((sum, row) => sum + Number(row.amount_cents || 0), 0) / 100;
    return [
      new Intl.DateTimeFormat("en-IN", { month: "short" }).format(
        new Date(year, monthIndex, 1),
      ),
      income,
      spend,
      year > now.getFullYear() ||
        (year === now.getFullYear() && monthIndex > now.getMonth()),
    ] as const;
  });
  const yearIncome = months.reduce((sum, month) => sum + month[1], 0);
  const yearSpend = months.reduce((sum, month) => sum + month[2], 0);
  const activeMonths = months.filter(
    (month) => month[1] > 0 || month[2] > 0,
  );
  const highest = activeMonths.length
    ? [...activeMonths].sort((left, right) => right[2] - left[2])[0]
    : null;
  const best = activeMonths.length
    ? [...activeMonths].sort(
        (left, right) => right[1] - right[2] - (left[1] - left[2]),
      )[0]
    : null;
  const hasData = activeMonths.length > 0;
  const chartMaximum = Math.max(
    1,
    ...months.flatMap((month) => [month[1], month[2]]),
  );
  return (
    <div className={styles.destinationStack}>
      <section className={styles.yearMetrics}>
        <Metric label="Year income" value={money.format(yearIncome)} tone="positive" />
        <Metric label="Year spending" value={money.format(yearSpend)} tone="negative" />
        <Metric label="Average spend" value={money.format(activeMonths.length ? yearSpend / activeMonths.length : 0)} tone="primary" />
        <Metric label="Year position" value={money.format(yearIncome - yearSpend)} tone={yearIncome - yearSpend < 0 ? "negative" : "positive"} />
      </section>
      <section className="luxuryCard">
        <div className={styles.sectionHeading}>
          <div><p className="eyebrow">{year} overview</p><h2>Income and spending</h2></div>
          <div className={styles.chartLegend}><span data-tone="income" />Income <span data-tone="spend" />Spend</div>
        </div>
        <div className={styles.yearChart}>
          {months.map(([label, income, spend, future]) => (
            <div
              className={styles.monthColumn}
              data-future={future || undefined}
              key={label}
              title={`${label}: income ${money.format(income)}, spending ${money.format(spend)}`}
            >
              <div>
                <span data-series="income" style={{ height: `${Math.max(income ? 3 : 0, (income / chartMaximum) * 210)}px` }} />
                <span data-series="spend" style={{ height: `${Math.max(spend ? 3 : 0, (spend / chartMaximum) * 210)}px` }} />
              </div>
              <small>{label}</small>
            </div>
          ))}
        </div>
        <p className={styles.chartSummary}>
          {hasData
            ? `${highest?.[0]} was the highest-spending month at ${money.format(highest?.[2] ?? 0)}.`
            : `No confirmed activity is recorded for ${year}.`}
        </p>
      </section>
      <section className={styles.yearBreakdown}>
        <InsightCard eyebrow="Best month" title={best?.[0] ?? "Not available"} copy={best ? `Monthly position was ${money.format(best[1] - best[2])}.` : "No confirmed monthly position."} tone="positive" />
        <InsightCard eyebrow="Highest commitment" title={highest?.[0] ?? "Not available"} copy={highest ? `Spending reached ${money.format(highest[2])}.` : "No confirmed commitments."} tone="negative" />
        <InsightCard eyebrow="Active months" title={`${activeMonths.length} month${activeMonths.length === 1 ? "" : "s"}`} copy="Months without records are not treated as zero activity." tone="primary" />
      </section>
    </div>
  );
}

function InsightsView({
  data,
  monthLabel,
  selectedMonth,
}: {
  data: MonthPreview;
  monthLabel: string;
  selectedMonth: string;
}) {
  const finance = useFinance();
  const conversationKey = `expense-ai-insights:${finance.user?.id ?? ""}`;
  const [explanation, setExplanation] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<AIChatMessage[]>(
    () => readStoredAIConversation(conversationKey),
  );
  const [aiResponse, setAIResponse] = useState<AIInsightResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const [aiError, setAIError] = useState("");
  useEffect(() => {
    if (conversationKey) {
      window.sessionStorage.setItem(conversationKey, JSON.stringify(messages.slice(-24)));
    }
  }, [conversationKey, messages]);
  const position = data.income - data.spent;
  const largest = [...data.categories].sort((a, b) => b.actual - a.actual)[0];
  const uncategorized = data.expenses.filter((expense) => !expense.category_id);
  const uncategorizedAmount =
    uncategorized.reduce(
      (sum, expense) => sum + Number(expense.amount_cents || 0),
      0,
    ) / 100;
  const typeDrivers = [
    ["regular", "Regular"],
    ["irregular", "Irregular"],
    ["variable", "Variable"],
    ["obligations", "Obligations"],
    ["savings", "Savings"],
    ["assets", "Assets"],
  ]
    .map(([id, title]) => ({
      title,
      amount: data.categories
        .filter((category) => category.type === id)
        .reduce((sum, category) => sum + category.actual, 0),
    }))
    .filter((item) => item.amount > 0);

  async function askPrivateAI() {
    const question = prompt.trim();
    if (!question || asking) return;
    setAsking(true);
    setAIError("");
    const nextMessages: AIChatMessage[] = [
      ...messages,
      { role: "user", content: question },
    ];
    setMessages(nextMessages);
    setPrompt("");
    try {
      const response = await finance.askAI({
        message: question,
        selectedMonth,
        history: messages.slice(-12),
      });
      setAIResponse(response);
      setMessages([
        ...nextMessages,
        { role: "assistant", content: response.answer },
      ]);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "";
      const lowered = message.toLowerCase();
      setAIError(
        lowered.includes("too many requests")
          ? "The private assistant is taking a short pause. Try again in one minute."
          : lowered.includes("not enabled") || lowered.includes("not configured")
            ? "Private AI insights are not enabled for this environment yet."
            : lowered.includes("reconnect")
              ? message
              : "The private assistant could not prepare a briefing. Your confirmed data is unchanged.",
      );
      setMessages(messages);
      setPrompt(question);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className={styles.destinationStack}>
      <section className={styles.insightHero}>
        <div><p className="eyebrow">Private intelligence</p><h2>This month&apos;s briefing</h2></div>
        <span>Verified metrics · Optional AI</span>
      </section>
      <section className={styles.insightGrid}>
        <InsightCard
          eyebrow="Position"
          title={data.spent === 0 ? "No activity" : money.format(position)}
          copy={data.spent === 0 ? `No confirmed records for ${monthLabel}.` : position >= 0 ? "Income is currently ahead of recorded spending." : "Recorded spending currently exceeds income."}
          tone={position < 0 ? "negative" : "positive"}
        />
        <InsightCard
          eyebrow="Largest driver"
          title={largest?.actual ? `${largest.name} · ${money.format(largest.actual)}` : "Not available"}
          copy={`Largest confirmed commitment for ${monthLabel}.`}
          tone="primary"
        />
        <InsightCard
          eyebrow="Data hygiene"
          title={
            uncategorized.length
              ? `${uncategorized.length} item${uncategorized.length === 1 ? "" : "s"} need review`
              : "All categorized"
          }
          copy={
            uncategorized.length
              ? `${money.format(uncategorizedAmount)} remains uncategorized.`
              : "No uncategorized records for this month."
          }
          tone={uncategorized.length ? "negative" : "positive"}
        />
      </section>
      <section className="luxuryCard">
        <div className={styles.sectionHeading}>
          <div><p className="eyebrow">Spending composition</p><h2>Where commitments are concentrated</h2></div>
          <LuxuryButton variant="quiet" onClick={() => setExplanation(explanation ? null : largest?.actual ? `${largest.name} is the largest confirmed driver for ${monthLabel} at ${money.format(largest.actual)}.` : `No confirmed spending is recorded for ${monthLabel}.`)}>
            {explanation ? "Hide explanation" : "Explain"}
          </LuxuryButton>
        </div>
        <div className={styles.driverList}>
          {typeDrivers.length ? (
            typeDrivers.map((driver) => (
              <div key={driver.title}>
                <strong>{driver.title}</strong>
                <div>
                  <span
                    style={{
                      width: `${data.spent > 0 ? (driver.amount / data.spent) * 100 : 0}%`,
                    }}
                  />
                </div>
                <span>{money.format(driver.amount)}</span>
              </div>
            ))
          ) : (
            <p className={styles.inlineEmpty}>No confirmed spending for this month.</p>
          )}
        </div>
        {explanation && <p className={styles.explanation}>{explanation}</p>}
      </section>
      <section className={styles.aiStudio} aria-labelledby="ai-insights-title">
        <div className={styles.aiStudioHeading}>
          <div>
            <p className="eyebrow">Private AI briefing</p>
            <h2 id="ai-insights-title">Ask about {monthLabel}</h2>
            <p>
              Opt-in and read only. The model receives category and monthly
              aggregates from your complete synced history—not
              notes, transaction descriptions, or your email address.
            </p>
          </div>
          <span className={styles.aiPrivacyBadge}>Aggregates only</span>
        </div>

        <div className={styles.aiSuggestions} aria-label="Suggested questions">
          {[
            "How does spending compare with income?",
            "Where is spending concentrated?",
            "What needs attention this month?",
          ].map((suggestion) => (
            <button
              type="button"
              key={suggestion}
              onClick={() => setPrompt(suggestion)}
              disabled={asking}
            >
              {suggestion}
            </button>
          ))}
        </div>

        {messages.length > 0 && (
          <div className={styles.aiConversation} aria-live="polite">
            <button type="button" className={styles.aiClearButton} onClick={() => setMessages([])}>
              Clear chat
            </button>
            {messages.map((message, index) => (
              <article data-role={message.role} key={`${message.role}-${index}`}>
                <span>{message.role === "user" ? "You" : "Private AI"}</span>
                <FormattedAIMessage content={message.content} />
              </article>
            ))}
          </div>
        )}

        {asking && (
          <div className={styles.aiThinking} role="status">
            <span />
            <span />
            <span />
            <p>Preparing a concise briefing from confirmed aggregates…</p>
          </div>
        )}

        {aiError && (
          <div className={styles.aiError} role="alert">
            <strong>Briefing paused</strong>
            <p>{aiError}</p>
          </div>
        )}

        <label className={styles.aiComposer}>
          <textarea
            aria-label="Question for private AI"
            value={prompt}
            maxLength={4000}
            rows={3}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                prompt.trim()
              ) {
                event.preventDefault();
                void askPrivateAI();
              }
            }}
            placeholder="Ask a detailed question about any month, year, category, or plan…"
          />
          <div>
            <small>{prompt.length}/4000 · ⌘ Enter to ask</small>
            <LuxuryButton
              disabled={!finance.online || asking || !prompt.trim()}
              onClick={() => void askPrivateAI()}
            >
              {asking ? "Preparing…" : "Ask private AI"}
            </LuxuryButton>
          </div>
        </label>

        {aiResponse && (
          <footer className={styles.aiSourceNote}>
            Based on {aiResponse.sourceSummary.expenseRecords} expense and{" "}
            {aiResponse.sourceSummary.incomeRecords} income record
            {aiResponse.sourceSummary.incomeRecords === 1 ? "" : "s"} across{" "}
            {aiResponse.sourceSummary.categoryGroups} spending group
            {aiResponse.sourceSummary.categoryGroups === 1 ? "" : "s"}.
            {aiResponse.usage && (
              <span>
                Token use: {aiResponse.usage.totalTokens.toLocaleString("en-IN")}{" "}
                total ({aiResponse.usage.outputTokens.toLocaleString("en-IN")}{" "}
                response).
              </span>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}

function InsightCard({
  eyebrow, title, copy, tone,
}: {
  eyebrow: string; title: string; copy: string; tone: "positive" | "negative" | "primary";
}) {
  return (
    <article className={styles.insightCard} data-tone={tone}>
      <p className="eyebrow">{eyebrow}</p>
      <strong>{title}</strong>
      <p>{copy}</p>
    </article>
  );
}

function BudgetView({
  data,
  month,
  monthLabel,
  syncing,
  onSaveCategory,
  onSaveCategories,
  onSavePlan,
  onDeleteCategory,
}: {
  data: MonthPreview;
  month: Date;
  monthLabel: string;
  syncing: boolean;
  onSaveCategory: (input: {
    id?: string;
    name: string;
    type: ExpenseType;
    monthlyBudget: number;
    effectiveFrom: string;
  }) => Promise<boolean>;
  onSaveCategories: (updates: Record<string, number>, effectiveFrom: string) => Promise<boolean>;
  onSavePlan: (year: number, month: number, rupees: number) => Promise<boolean>;
  onDeleteCategory: (id: string) => Promise<boolean>;
}) {
  const finance = useFinance();
  const coachConversationKey = `expense-ai-budget:${finance.user?.id ?? ""}`;
  const [budgetTab, setBudgetTab] = useState<"plan" | "coach" | "history">("plan");
  const [plannedIncome, setPlannedIncome] = useState(
    formatRupeesInput(data.planned),
  );
  const [expandedGroup, setExpandedGroup] = useState<string | null>("Regular commitments");
  const [saveMessage, setSaveMessage] = useState("");
  const [categoryEditor, setCategoryEditor] = useState<SheetCategory | "new" | null>(null);
  const [coachQuestion, setCoachQuestion] = useState("");
  const [coachMessages, setCoachMessages] = useState<AIChatMessage[]>(
    () => readStoredAIConversation(coachConversationKey),
  );
  const [coachError, setCoachError] = useState("");
  const [askingCoach, setAskingCoach] = useState(false);
  useEffect(() => {
    if (coachConversationKey) {
      window.sessionStorage.setItem(
        coachConversationKey,
        JSON.stringify(coachMessages.slice(-24)),
      );
    }
  }, [coachConversationKey, coachMessages]);
  const groupDefinitions = [
    ["Regular commitments", ["regular"]],
    ["Irregular commitments", ["irregular"]],
    ["Variable spending", ["variable"]],
    ["Obligations", ["obligations"]],
    ["Savings & assets", ["savings", "assets"]],
  ] as const;
  const groups = groupDefinitions.map(([name, types]) => ({
    name,
    categories: data.categories
      .filter(
        (category) => category.id && (types as readonly string[]).includes(category.type),
      )
      .map((category) => ({
        id: category.id,
        name: category.name,
        type: category.type as ExpenseType,
        budget: category.budget,
      })),
  }));
  const [categoryBudgets, setCategoryBudgets] = useState<Record<string, number>>(
    () =>
      Object.fromEntries(
        groups
          .flatMap((group) => group.categories)
          .map((category) => [category.id, category.budget]),
      ),
  );
  const spendingAllocated = groups
    .filter((group) => group.name !== "Savings & assets")
    .flatMap((group) => group.categories)
    .reduce((sum, category) => sum + (categoryBudgets[category.id] ?? category.budget), 0);
  const wealthAllocated = groups
    .filter((group) => group.name === "Savings & assets")
    .flatMap((group) => group.categories)
    .reduce((sum, category) => sum + (categoryBudgets[category.id] ?? category.budget), 0);
  const allocated = spendingAllocated + wealthAllocated;
  const plannedIncomeValue = parseRupeesInput(plannedIncome);
  const totalBudget = data.categories
    .filter((category) => category.id && category.type !== "assets")
    .reduce(
      (sum, category) =>
        sum + (categoryBudgets[category.id] ?? category.budget),
      0,
    );
  const allocationPercent = plannedIncomeValue > 0
    ? Math.min(100, Math.round((allocated / plannedIncomeValue) * 100))
    : 0;
  async function askBudgetCoach() {
    const question = coachQuestion.trim();
    if (!question || askingCoach) return;
    setAskingCoach(true);
    setCoachError("");
    const nextMessages: AIChatMessage[] = [
      ...coachMessages,
      { role: "user", content: question },
    ];
    setCoachMessages(nextMessages);
    setCoachQuestion("");
    try {
      const response = await finance.askAI({
        message: question,
        selectedMonth: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`,
        history: coachMessages.slice(-12),
      });
      setCoachMessages([
        ...nextMessages,
        { role: "assistant", content: response.answer },
      ]);
    } catch (error) {
      setCoachError(error instanceof Error ? error.message : "Budget Coach is temporarily unavailable.");
      setCoachMessages(coachMessages);
      setCoachQuestion(question);
    } finally {
      setAskingCoach(false);
    }
  }
  return (
    <div className={styles.destinationStack}>
      <section className={styles.aiSuggestions} aria-label="Budget sections">
        <button type="button" aria-pressed={budgetTab === "plan"} onClick={() => setBudgetTab("plan")}>Plan</button>
        <button type="button" aria-pressed={budgetTab === "coach"} onClick={() => setBudgetTab("coach")}>AI Budget Coach</button>
        <button type="button" aria-pressed={budgetTab === "history"} onClick={() => setBudgetTab("history")}>Change history</button>
      </section>
      {budgetTab === "coach" ? (
        <section className={styles.aiStudio}>
          <div className={styles.aiStudioHeading}><div><p className="eyebrow">Read-only guidance</p><h2>AI Budget Coach</h2><p>Ask about any month, year, category, or trend in your complete synced history. The coach cannot change a budget.</p></div><span className={styles.aiPrivacyBadge}>Private aggregates</span></div>
          <div className={styles.aiSuggestions}>
            {[
              "Recommend monthly category budgets using the last 6 complete months. Show the average, suggested amount, and reason.",
              "Compare current budgets with the last 6 complete months and show only categories that need adjustment.",
              "Separate spending from savings and suggest a realistic monthly savings target using my history.",
            ].map((question) => <button type="button" key={question} onClick={() => setCoachQuestion(question)}>{question}</button>)}
          </div>
          {coachMessages.length > 0 && (
            <div className={styles.aiConversation} aria-live="polite">
              <button type="button" className={styles.aiClearButton} onClick={() => setCoachMessages([])}>
                Clear chat
              </button>
              {coachMessages.map((message, index) => (
                <article data-role={message.role} key={`${message.role}-${index}`}>
                  <span>{message.role === "user" ? "You" : "Budget Coach"}</span>
                  <FormattedAIMessage content={message.content} />
                </article>
              ))}
            </div>
          )}
          {coachError && <div className={styles.aiError}><strong>Coach unavailable</strong><p>{coachError}</p></div>}
          <div className={styles.aiComposer}><textarea maxLength={4000} value={coachQuestion} onChange={(event) => setCoachQuestion(event.target.value)} placeholder="Ask a detailed budget question or follow up…" /><div><small>{coachQuestion.length}/4000</small><LuxuryButton disabled={askingCoach || !coachQuestion.trim()} onClick={() => void askBudgetCoach()}>{askingCoach ? "Thinking…" : "Ask coach"}</LuxuryButton></div></div>
        </section>
      ) : budgetTab === "history" ? (
        <section className="luxuryCard">
          <div className={styles.sectionHeading}><div><p className="eyebrow">Audit trail</p><h2>Budget changes</h2></div></div>
          <div className={styles.budgetGroups}>{finance.snapshot.categories.flatMap((category) => {
            const versions = category.budget_versions ?? [];
            return versions.length > 1 ? versions.map((version) => ({ name: category.name, ...version })) : [];
          }).sort((a, b) => b.effective_from.localeCompare(a.effective_from)).map((version) => <article className={styles.budgetGroup} key={`${version.name}-${version.effective_from}`}><div className={styles.budgetGroupSummary}><span className={styles.budgetRail} /><div><strong>{version.name}</strong><small>{version.effective_from === "1900-01-01" ? "Original budget" : `Effective from ${new Date(`${version.effective_from}T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}`}</small></div><strong>{money.format(version.budget_cents / 100)}</strong></div></article>)}</div>
        </section>
      ) : (<>
      <section className={styles.budgetHero}>
        <div><p className="eyebrow">Budget plan</p><h2>Plan in {monthLabel}</h2><p>Budgets continue forward until you change them. Earlier months stay unchanged.</p></div>
        <div className={styles.planEditor}>
          <label><span>Expected income (optional)</span><input aria-label="Expected income for this month" value={plannedIncome} onChange={(event) => {
            setPlannedIncome(formatRupeesInput(event.target.value));
            setSaveMessage("Unsaved expected income.");
          }} inputMode="numeric" /></label>
          <LuxuryButton
            disabled={syncing || plannedIncomeValue === data.planned}
            onClick={async () => {
              const saved = await onSavePlan(
                month.getFullYear(),
                month.getMonth() + 1,
                plannedIncomeValue,
              );
              setSaveMessage(saved ? "Expected income saved." : "Expected income was not changed.");
            }}
          >
            {syncing ? "Saving…" : "Save plan"}
          </LuxuryButton>
        </div>
      </section>
      <section className={styles.budgetHealth}>
        <div><strong>Budget health</strong><span>{plannedIncomeValue > 0 ? `${allocationPercent}% of expected income allocated` : "Expected income is optional"}</span></div>
        <div><span style={{ width: `${allocationPercent}%` }} /></div>
        <p>{money.format(spendingAllocated)} spending · {money.format(wealthAllocated)} savings and assets · {money.format(allocated)} total.</p>
      </section>
      <section className={styles.budgetTotalSummary} aria-label={`${monthLabel} total budget`}>
        <div>
          <span aria-hidden="true">Σ</span>
          <div>
            <p>Total monthly budget</p>
            <small>{monthLabel}</small>
          </div>
        </div>
        <strong>{money.format(totalBudget)}</strong>
      </section>
      <section className={styles.categoryCommand}>
        <div>
          <p className="eyebrow">Category structure</p>
          <h2>Organise where your money goes</h2>
          <p>Create categories, rename them, change their type, or update their monthly budget.</p>
        </div>
        <LuxuryButton
          disabled={syncing}
          onClick={() => setCategoryEditor("new")}
        >
          + Add category
        </LuxuryButton>
      </section>
      {!data.categories.some((category) => category.id) && (
        <section className={styles.categoryEmpty}>
          <span aria-hidden="true">＋</span>
          <h2>Create your first category</h2>
          <p>Start with a category such as Groceries, Rent, or Transport. You can change it at any time.</p>
          <LuxuryButton onClick={() => setCategoryEditor("new")}>
            Add first category
          </LuxuryButton>
        </section>
      )}
      <section className={styles.budgetGroups}>
        {groups.map((group) => {
          const amount = group.categories.reduce(
            (sum, category) =>
              sum + (categoryBudgets[category.id] ?? category.budget),
            0,
          );
          const expanded = expandedGroup === group.name;
          const groupDirty = group.categories.some(
            (category) =>
              (categoryBudgets[category.id] ?? category.budget) !==
              category.budget,
          );
          return (
            <article className={styles.budgetGroup} key={group.name}>
              <div className={styles.budgetGroupSummary}>
                <span className={styles.budgetRail} />
                <div><strong>{group.name}</strong><small>{group.categories.length} categories</small></div>
                <div className={styles.budgetProgress}><span style={{ width: `${Math.min(100, (amount / Math.max(allocated, 1)) * 100)}%` }} /></div>
                <strong className={styles.budgetGroupTotal}>
                  <small>Group budget</small>
                  {money.format(amount)}
                </strong>
                <LuxuryButton
                  variant="quiet"
                  aria-expanded={expanded}
                  onClick={() => setExpandedGroup(expanded ? null : group.name)}
                >
                  {expanded ? "Close" : "Review"}
                </LuxuryButton>
              </div>
              {expanded && (
                <div className={styles.budgetCategoryList}>
                  <div className={styles.budgetCategoryHeader}><span>Category</span><span>Monthly budget</span><span>Actions</span></div>
                  {group.categories.map((category) => (
                    <div className={styles.budgetCategoryItem} key={category.id}>
                      <strong>{category.name}</strong>
                      <label>
                        <span className={styles.srAnnouncement}>{category.name} monthly budget</span>
                        ₹
                        <input
                          aria-label={`${category.name} monthly budget`}
                          value={formatRupeesInput(categoryBudgets[category.id] ?? category.budget)}
                          onChange={(event) => {
                            setCategoryBudgets((current) => ({
                              ...current,
                              [category.id]: parseRupeesInput(event.target.value),
                            }));
                            setSaveMessage("Unsaved budget changes.");
                          }}
                          inputMode="numeric"
                        />
                      </label>
                      <LuxuryButton
                        variant="quiet"
                        aria-label={`Edit ${category.name}`}
                        onClick={() => {
                          const source = data.categories.find((item) => item.id === category.id);
                          if (source) setCategoryEditor(source);
                        }}
                      >
                        Edit
                      </LuxuryButton>
                    </div>
                  ))}
                  <div className={styles.budgetSaveRow}>
                    <span /><span />
                    <LuxuryButton
                      disabled={syncing || !groupDirty}
                      onClick={async () => {
                        const updates = Object.fromEntries(
                          group.categories.map((category) => [
                            category.id,
                            categoryBudgets[category.id] ?? category.budget,
                          ]),
                        );
                        const effectiveFrom = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-01`;
                        const saved = await onSaveCategories(updates, effectiveFrom);
                        setSaveMessage(
                          saved
                            ? `${group.name} saved from ${monthLabel} onward. Earlier months were not changed.`
                            : `${group.name} was not changed.`,
                        );
                      }}
                    >
                      {syncing ? "Saving…" : groupDirty ? "Save changes" : "Saved"}
                    </LuxuryButton>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </section>
      {saveMessage && <p className={styles.settingsFeedback} role="status">{saveMessage}</p>}
      {categoryEditor && (
        <CategoryDialog
          category={categoryEditor === "new" ? null : categoryEditor}
          categories={data.categories.filter((category) => category.id)}
          monthLabel={monthLabel}
          syncing={syncing}
          onClose={() => setCategoryEditor(null)}
          onSave={async (input) => {
            const effectiveFrom = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-01`;
            const saved = await onSaveCategory({ ...input, effectiveFrom });
            setSaveMessage(saved ? `${input.name.trim()} saved.` : `${input.name.trim()} was not changed.`);
            return saved;
          }}
          onDelete={async (id) => {
            const deleted = await onDeleteCategory(id);
            setSaveMessage(deleted ? "Category deleted. Existing expenses are now Uncategorized." : "Category was not deleted.");
            return deleted;
          }}
        />
      )}
      </>)}
    </div>
  );
}

const categoryTypeOptions: Array<{ value: ExpenseType; label: string }> = [
  { value: "regular", label: "Regular" },
  { value: "irregular", label: "Irregular" },
  { value: "variable", label: "Variable" },
  { value: "obligations", label: "Obligations" },
  { value: "savings", label: "Savings" },
  { value: "assets", label: "Assets" },
];

function CategoryDialog({
  category,
  categories,
  monthLabel,
  syncing,
  onClose,
  onSave,
  onDelete,
}: {
  category: SheetCategory | null;
  categories: SheetCategory[];
  monthLabel: string;
  syncing: boolean;
  onClose: () => void;
  onSave: (input: {
    id?: string;
    name: string;
    type: ExpenseType;
    monthlyBudget: number;
  }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [type, setType] = useState<ExpenseType>(
    (category?.type as ExpenseType | undefined) ?? "variable",
  );
  const [monthlyBudget, setMonthlyBudget] = useState(
    category?.budget ? String(category.budget) : "",
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState("");
  const trimmedName = name.trim();
  const numericBudget = Number(monthlyBudget || 0);
  const duplicateName = categories.some(
    (item) =>
      item.id !== category?.id &&
      item.name.trim().toLocaleLowerCase() === trimmedName.toLocaleLowerCase(),
  );
  const canSave =
    trimmedName.length > 0 &&
    trimmedName.length <= 80 &&
    !duplicateName &&
    Number.isFinite(numericBudget) &&
    numericBudget >= 0;

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, saving]);

  async function save() {
    if (!trimmedName) {
      setFormError("Enter a category name.");
      return;
    }
    if (duplicateName) {
      setFormError("A category with this name already exists.");
      return;
    }
    if (!Number.isFinite(numericBudget) || numericBudget < 0) {
      setFormError("Enter a monthly budget of zero or more.");
      return;
    }
    setSaving(true);
    setFormError("");
    const saved = await onSave({
      id: category?.id,
      name: trimmedName,
      type,
      monthlyBudget: numericBudget,
    });
    setSaving(false);
    if (saved) onClose();
    else setFormError("The category was not uploaded. Review the sync status.");
  }

  async function remove() {
    if (!category?.id) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setFormError("");
    const deleted = await onDelete(category.id);
    setSaving(false);
    if (deleted) onClose();
    else setFormError("The category was not deleted. Review the sync status.");
  }

  return (
    <div className={styles.modalBackdrop} role="presentation">
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-dialog-title"
      >
        <div className={styles.modalHeading}>
          <div>
            <p className="eyebrow">Budget structure</p>
            <h2 id="category-dialog-title">
              {category ? "Edit category" : "New category"}
            </h2>
          </div>
          <button
            className="iconButton"
            type="button"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p className={styles.previewNotice}>
          Category details sync across your devices. Budget changes apply from {monthLabel} onward.
        </p>
        <label className={styles.field}>
          <span>Name</span>
          <input
            autoFocus
            maxLength={80}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setFormError("");
            }}
            placeholder="e.g. Groceries"
          />
        </label>
        <label className={styles.field}>
          <span>Type</span>
          <select
            value={type}
            onChange={(event) => setType(event.target.value as ExpenseType)}
          >
            {categoryTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Monthly budget</span>
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={monthlyBudget}
            onChange={(event) => {
              setMonthlyBudget(event.target.value);
              setFormError("");
            }}
            placeholder="₹0"
          />
        </label>
        {formError && <p className={styles.formError} role="alert">{formError}</p>}
        <div className={styles.modalActions}>
          {category && (
            <LuxuryButton
              variant="destructive"
              disabled={saving || syncing}
              onClick={() => void remove()}
            >
              {confirmDelete ? "Confirm delete" : "Delete category"}
            </LuxuryButton>
          )}
          <span className={styles.actionSpacer} />
          <LuxuryButton variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </LuxuryButton>
          <LuxuryButton
            disabled={saving || syncing || !canSave}
            onClick={() => void save()}
          >
            {saving || syncing ? "Saving…" : "Save category"}
          </LuxuryButton>
        </div>
        {confirmDelete && (
          <p className={styles.deleteNotice} role="status">
            Existing expenses will remain and move to Uncategorized after deletion.
          </p>
        )}
      </section>
    </div>
  );
}

function SettingsView({
  data,
  monthLabel,
  onAnnounce,
}: {
  data: MonthPreview;
  monthLabel: string;
  onAnnounce: (message: string) => void;
}) {
  const finance = useFinance();
  const [automaticSync, setAutomaticSync] = useState(
    () => localStorage.getItem("montaire.autoSync") === "true",
  );
  const [actionStatus, setActionStatus] = useState(
    finance.status,
  );
  function reportAction(message: string) {
    setActionStatus(message);
    onAnnounce(message);
  }
  return (
    <div className={styles.destinationStack}>
      <section className={styles.settingsStatus}>
        <span>✓</span>
        <div><strong>Supabase connected</strong><p>{finance.user?.email}</p></div>
        <small>Synced securely</small>
      </section>
      <section className="luxuryCard">
        <div className={styles.sectionHeading}><div><p className="eyebrow">Appearance</p><h2>Your atmosphere</h2></div></div>
        <ThemePicker />
      </section>
      <section className={styles.settingsList}>
        <label className={styles.settingsSwitch}>
          <div><strong>Automatic sync</strong><small>Sync safely when this device is online</small></div>
          <input
            type="checkbox"
            checked={automaticSync}
            onChange={(event) => {
              setAutomaticSync(event.target.checked);
              localStorage.setItem(
                "montaire.autoSync",
                String(event.target.checked),
              );
              setActionStatus(
                `Automatic sync ${event.target.checked ? "enabled" : "disabled"} on this device.`,
              );
            }}
          />
          <span aria-hidden="true" />
        </label>
        <button
          type="button"
          onClick={() => {
            downloadJSON(
              `ExpenseTracker-Backup-${new Date().toISOString()}.json`,
              {
                formatVersion: 2,
                exportedAt: new Date().toISOString(),
                revision: finance.snapshot.highWater,
                categories: finance.snapshot.categories,
                expenses: finance.snapshot.expenses,
                incomes: finance.snapshot.incomes,
                monthlyPlans: finance.snapshot.plans,
              },
            );
            reportAction("Full backup created.");
          }}
        >
          <div><strong>Full backup</strong><small>Export categories, income, expenses, and plans as JSON</small></div><span>›</span>
        </button>
        <button
          type="button"
          onClick={() => {
            exportMonthCSV(data, monthLabel);
            reportAction(`${monthLabel} CSV exported.`);
          }}
        >
          <div><strong>Export data</strong><small>Create an Excel-style CSV for {monthLabel}</small></div><span>›</span>
        </button>
        <button
          type="button"
          disabled={finance.syncing}
          onClick={async () => {
            const refreshed = await finance.refresh();
            reportAction(refreshed ? "Sync completed." : "Sync needs attention.");
          }}
        >
          <div><strong>{finance.syncing ? "Syncing…" : "Sync now"}</strong><small>Request a conflict-safe V3 synchronization</small></div><span>›</span>
        </button>
        <button
          type="button"
          onClick={() => void finance.signOut()}
        >
          <div><strong>Sign out</strong><small>End this browser session; cloud records remain unchanged</small></div><span>›</span>
        </button>
      </section>
      <details className={styles.settingsDiagnostics}>
        <summary>Sync diagnostics</summary>
        <div>
          <span>Protocol</span>
          <strong>Conflict-safe V3</strong>
          <span>Cloud revision</span>
          <strong>{finance.snapshot.highWater}</strong>
          <span>Connection</span>
          <strong>{finance.online ? "Online" : "Offline"}</strong>
        </div>
      </details>
      <p className={styles.settingsFeedback} role="status">{actionStatus}</p>
    </div>
  );
}

function LoadingScreen() {
  return (
    <main className={styles.authShell}>
      <section className={styles.authCard} aria-busy="true">
        <span className={styles.brandMark}>M</span>
        <p className="eyebrow">Private wealth intelligence</p>
        <h1>Preparing your workspace</h1>
        <div className={styles.authLoading}>
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
        <p>Your confirmed information remains protected.</p>
      </section>
    </main>
  );
}

function AuthScreen() {
  const finance = useFinance();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function authenticate(mode: "sign-in" | "sign-up") {
    setBusy(true);
    setMessage(mode === "sign-in" ? "Signing in securely…" : "Creating your private workspace…");
    try {
      if (mode === "sign-in") {
        await finance.signIn(email.trim(), password);
      } else {
        setMessage(await finance.signUp(email.trim(), password));
      }
    } catch (caught) {
      setMessage(
        caught instanceof Error ? caught.message : "Authentication was not completed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.authShell}>
      <section className={styles.authCard}>
        <div className={styles.authBrand}>
          <span className={styles.brandMark}>M</span>
          <div><p className="eyebrow">Montaire</p><strong>Private Wealth Intelligence</strong></div>
        </div>
        <div className={styles.authIntro}>
          <h1>Welcome back</h1>
          <p>Use the same account as your Mac app. Supabase ownership rules keep every row private.</p>
        </div>
        <label className={styles.field}>
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <div className={styles.authActions}>
          <LuxuryButton
            variant="secondary"
            disabled={busy || !email || !password}
            onClick={() => void authenticate("sign-up")}
          >
            Create account
          </LuxuryButton>
          <LuxuryButton
            disabled={busy || !email || !password}
            onClick={() => void authenticate("sign-in")}
          >
            {busy ? "Please wait…" : "Sign in"}
          </LuxuryButton>
        </div>
        <p className={styles.authStatus} role="status">{message}</p>
      </section>
    </main>
  );
}

function ConflictBanner({
  pending,
  onChoose,
}: {
  pending: PendingConflict;
  onChoose: (
    conflict: SyncConflict,
    decision: "local" | "cloud",
  ) => Promise<void>;
}) {
  const finance = useFinance();
  function label(conflict: SyncConflict): string {
    if (conflict.entity === "category") {
      return (
        finance.snapshot.categories.find((row) => row.id === conflict.key)?.name ??
        "Deleted category"
      );
    }
    if (conflict.entity === "expense") {
      const row = finance.snapshot.expenses.find(
        (item) => item.id === conflict.key,
      );
      return row?.title || row?.notes || "Deleted expense";
    }
    if (conflict.entity === "income") {
      return (
        finance.snapshot.incomes.find((row) => row.id === conflict.key)?.source ??
        "Deleted income"
      );
    }
    return "Monthly income plan";
  }
  return (
    <section className={styles.conflictBanner} role="alert">
      <div className={styles.conflictHeading}>
        <div>
          <p className="eyebrow">Conflict-safe V3 sync</p>
          <strong>
            {pending.conflicts.length} decision
            {pending.conflicts.length === 1 ? "" : "s"} required
          </strong>
        </div>
        <span>The rejected batch changed nothing.</span>
      </div>
      {pending.conflicts.map((conflict) => {
        const id = `${conflict.entity}|${conflict.key}`;
        const decision = pending.decisions[id];
        return (
          <div className={styles.conflictRow} key={id}>
            <div>
              <strong>{label(conflict)}</strong>
              <small>
                Browser r{conflict.expected_revision} · Cloud r
                {conflict.actual_revision}
              </small>
            </div>
            <div>
              <LuxuryButton
                variant={decision === "local" ? "primary" : "secondary"}
                onClick={() => void onChoose(conflict, "local")}
              >
                Keep browser
              </LuxuryButton>
              <LuxuryButton
                variant={decision === "cloud" ? "primary" : "secondary"}
                onClick={() => void onChoose(conflict, "cloud")}
              >
                Use cloud
              </LuxuryButton>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function EntryDialog({
  kind,
  mode,
  recordID,
  initialCategoryID,
  month,
  snapshot,
  onClose,
  onSaveExpense,
  onSaveIncome,
  onDelete,
}: {
  kind: "expense" | "income";
  mode: "add" | "edit";
  recordID: string | null;
  initialCategoryID: string | null;
  month: Date;
  snapshot: FinanceSnapshot;
  onClose: () => void;
  onSaveExpense: (input: {
    id?: string;
    categoryId: string | null;
    title: string;
    amount: number;
    date: string;
  }) => Promise<boolean>;
  onSaveIncome: (input: {
    id?: string;
    source: string;
    amount: number;
    date: string;
  }) => Promise<boolean>;
  onDelete: (entity: "expense" | "income", key: string) => Promise<boolean>;
}) {
  const title = `${mode === "edit" ? "Edit" : "Add"} ${kind}`;
  const expense = recordID
    ? snapshot.expenses.find((row) => row.id === recordID)
    : undefined;
  const income = recordID
    ? snapshot.incomes.find((row) => row.id === recordID)
    : undefined;
  const today = new Date();
  const monthIsCurrent =
    month.getFullYear() === today.getFullYear() &&
    month.getMonth() === today.getMonth();
  const defaultDate = monthIsCurrent
    ? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
    : `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-01`;
  const [date, setDate] = useState(
    expense?.spent_on || income?.received_on || defaultDate,
  );
  const [description, setDescription] = useState(
    expense?.title || expense?.notes || income?.source || "",
  );
  const [amount, setAmount] = useState(
    String(
      expense
        ? Number(expense.amount_cents || 0) / 100
        : income
          ? Number(income.amount_cents || 0) / 100
          : "",
    ),
  );
  const [categoryID, setCategoryID] = useState(
    expense?.category_id || initialCategoryID || "",
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState("");
  const numericAmount = Number(amount);
  const canSave =
    Boolean(date) && Number.isFinite(numericAmount) && numericAmount > 0;

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, saving]);

  async function save() {
    if (!date) {
      setFormError("Choose a date.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError("Enter an amount greater than zero.");
      return;
    }
    setSaving(true);
    setFormError("");
    const saved =
      kind === "expense"
        ? await onSaveExpense({
            id: recordID || undefined,
            categoryId: categoryID || null,
            title: description,
            amount: numericAmount,
            date,
          })
        : await onSaveIncome({
            id: recordID || undefined,
            source: description,
            amount: numericAmount,
            date,
          });
    setSaving(false);
    if (saved) onClose();
    else setFormError("The change was not uploaded. Review the sync status.");
  }

  async function remove() {
    if (!recordID) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    const deleted = await onDelete(kind, recordID);
    setSaving(false);
    if (deleted) onClose();
    else setFormError("The record was not deleted. Review the sync status.");
  }

  return (
    <div className={styles.modalBackdrop} role="presentation">
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="entry-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className={styles.modalHeading}>
          <div>
            <p className="eyebrow">Private ledger</p>
            <h2 id="entry-dialog-title">{title}</h2>
          </div>
          <button
            className="iconButton"
            type="button"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p className={styles.previewNotice}>
          Your change is saved securely. If another device changed the same
          record, you will review both versions before anything is replaced.
        </p>
        <label className={styles.field}>
          <span>Date</span>
          <input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            autoFocus
          />
        </label>
        {kind === "expense" && (
          <label className={styles.field}>
            <span>Category</span>
            <select
              value={categoryID}
              onChange={(event) => setCategoryID(event.target.value)}
            >
              <option value="">Uncategorized</option>
              {snapshot.categories
                .filter((category) => category.type !== "assets")
                .map((category) => (
                  <option value={category.id} key={category.id}>
                    {category.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className={styles.field}>
          <span>{kind === "expense" ? "Description (optional)" : "Source (optional)"}</span>
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={kind === "expense" ? "Add a note or merchant" : "e.g. Salary"}
          />
        </label>
        <label className={styles.field}>
          <span>Amount</span>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="₹0"
          />
        </label>
        {formError && <p className={styles.formError} role="alert">{formError}</p>}
        <div className={styles.modalActions}>
          {recordID && (
            <LuxuryButton
              variant="destructive"
              disabled={saving}
              onClick={() => void remove()}
            >
              {confirmDelete ? "Confirm delete" : "Delete"}
            </LuxuryButton>
          )}
          <span className={styles.actionSpacer} />
          <LuxuryButton variant="secondary" onClick={onClose}>
            Cancel
          </LuxuryButton>
          <LuxuryButton disabled={saving || !canSave} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </LuxuryButton>
        </div>
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "positive" | "negative" | "primary";
}) {
  return (
    <article className={styles.metric}>
      <span>{label}</span>
      <strong data-tone={tone}>{value}</strong>
      <small>Confirmed</small>
    </article>
  );
}

function Commitment({
  name,
  meta,
  value,
  progress,
}: {
  name: string;
  meta: string;
  value: string;
  progress: number;
}) {
  return (
    <div className={styles.commitment}>
      <span className={styles.commitmentMark} />
      <div>
        <strong>{name}</strong>
        <small>{meta}</small>
      </div>
      <div className={styles.progress} aria-label={`${progress}% of plan`}>
        <span style={{ width: `${progress}%` }} />
      </div>
      <strong>{value}</strong>
    </div>
  );
}
