import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BatchResponse,
  CategoryRow,
  ExpenseRow,
  FinanceSnapshot,
  IncomeRow,
  MonthlyPlanRow,
  PullResponse,
  SyncOperation,
  Tombstone,
} from "./types";

function mergeRows<T>(
  existing: T[],
  changed: T[],
  keyFor: (row: T) => string,
): T[] {
  const merged = new Map(existing.map((row) => [keyFor(row), row]));
  changed.forEach((row) => merged.set(keyFor(row), row));
  return Array.from(merged.values());
}

function applyTombstones(
  snapshot: FinanceSnapshot,
  tombstones: Tombstone[],
): FinanceSnapshot {
  let categories = snapshot.categories;
  let expenses = snapshot.expenses;
  let incomes = snapshot.incomes;
  let plans = snapshot.plans;

  for (const tombstone of tombstones) {
    if (tombstone.entity === "category") {
      categories = categories.filter((row) => row.id !== tombstone.key);
    } else if (tombstone.entity === "expense") {
      expenses = expenses.filter((row) => row.id !== tombstone.key);
    } else if (tombstone.entity === "income") {
      incomes = incomes.filter((row) => row.id !== tombstone.key);
    } else {
      plans = plans.filter(
        (row) =>
          `${row.user_id}:${row.year}-${String(row.month).padStart(2, "0")}` !==
          tombstone.key,
      );
    }
  }

  return { ...snapshot, categories, expenses, incomes, plans };
}

export async function pullSnapshot(
  client: SupabaseClient,
  current: FinanceSnapshot,
  forceFull = false,
): Promise<FinanceSnapshot> {
  const afterRevision =
    forceFull || !current.hasSnapshot ? 0 : current.highWater;
  const { data, error } = await client.rpc("expense_pull_sync", {
    after_revision: afterRevision,
  });
  if (error) throw error;
  const pulled = data as PullResponse;

  if (afterRevision === 0) {
    return {
      categories: [...(pulled.categories ?? [])].sort(
        (left, right) => left.sort_order - right.sort_order,
      ),
      expenses: [...(pulled.expenses ?? [])].sort((left, right) =>
        right.spent_on.localeCompare(left.spent_on),
      ),
      incomes: [...(pulled.incomes ?? [])].sort((left, right) =>
        right.received_on.localeCompare(left.received_on),
      ),
      plans: pulled.plans ?? [],
      highWater: pulled.high_water ?? 0,
      hasSnapshot: true,
    };
  }

  const merged: FinanceSnapshot = {
    categories: mergeRows<CategoryRow>(
      current.categories,
      pulled.categories ?? [],
      (row) => row.id,
    ).sort((left, right) => left.sort_order - right.sort_order),
    expenses: mergeRows<ExpenseRow>(
      current.expenses,
      pulled.expenses ?? [],
      (row) => row.id,
    ).sort((left, right) => right.spent_on.localeCompare(left.spent_on)),
    incomes: mergeRows<IncomeRow>(
      current.incomes,
      pulled.incomes ?? [],
      (row) => row.id,
    ).sort((left, right) => right.received_on.localeCompare(left.received_on)),
    plans: mergeRows<MonthlyPlanRow>(
      current.plans,
      pulled.plans ?? [],
      (row) => `${row.user_id}:${row.year}-${row.month}`,
    ),
    highWater: pulled.high_water ?? current.highWater,
    hasSnapshot: true,
  };
  return applyTombstones(merged, pulled.tombstones ?? []);
}

export async function applySyncBatch(
  client: SupabaseClient,
  operations: SyncOperation[],
): Promise<BatchResponse> {
  const batchID = crypto.randomUUID();
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await client.rpc("expense_apply_sync_batch", {
      p_batch_id: batchID,
      p_operations: operations,
    });
    if (!error) return data as BatchResponse;
    lastError = error;
  }
  throw lastError;
}
