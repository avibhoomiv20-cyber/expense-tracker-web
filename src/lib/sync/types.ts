export type ExpenseType =
  | "regular"
  | "irregular"
  | "variable"
  | "obligations"
  | "savings"
  | "assets";

export type CategoryRow = {
  id: string;
  user_id: string;
  name: string;
  type: ExpenseType;
  monthly_budget_cents: number;
  budget_versions: Array<{
    effective_from: string;
    budget_cents: number;
  }>;
  sort_order: number;
  is_default: boolean;
  updated_at: string;
  revision: number;
};

export type ExpenseRow = {
  id: string;
  user_id: string;
  category_id: string | null;
  category_name: string | null;
  expense_type: ExpenseType;
  title: string | null;
  notes: string | null;
  amount_cents: number;
  spent_on: string;
  updated_at: string;
  revision: number;
};

export type IncomeRow = {
  id: string;
  user_id: string;
  source: string;
  notes: string | null;
  amount_cents: number;
  received_on: string;
  updated_at: string;
  revision: number;
};

export type MonthlyPlanRow = {
  user_id: string;
  year: number;
  month: number;
  planned_income_cents: number;
  updated_at: string;
  revision: number;
};

export type Tombstone = {
  entity: SyncEntity;
  key: string;
  revision: number;
  deleted_at: string;
};

export type PullResponse = {
  high_water: number;
  categories: CategoryRow[];
  expenses: ExpenseRow[];
  incomes: IncomeRow[];
  plans: MonthlyPlanRow[];
  tombstones: Tombstone[];
};

export type SyncEntity = "category" | "expense" | "income" | "monthly_plan";
export type SyncAction = "upsert" | "delete";

export type SyncOperation = {
  entity: SyncEntity;
  action: SyncAction;
  key: string;
  base_revision: number;
  row: Record<string, unknown> | null;
};

export type SyncConflict = {
  entity: SyncEntity;
  key: string;
  expected_revision: number;
  actual_revision: number;
};

export type BatchResponse = {
  status: "applied" | "conflict";
  batch_id: string;
  high_water: number;
  conflicts: SyncConflict[];
};

export type PendingConflict = {
  conflicts: SyncConflict[];
  operations: SyncOperation[];
  decisions: Record<string, "local" | "cloud">;
  savedAt: string;
};

export type FinanceSnapshot = {
  categories: CategoryRow[];
  expenses: ExpenseRow[];
  incomes: IncomeRow[];
  plans: MonthlyPlanRow[];
  highWater: number;
  hasSnapshot: boolean;
};

export const EMPTY_SNAPSHOT: FinanceSnapshot = {
  categories: [],
  expenses: [],
  incomes: [],
  plans: [],
  highWater: 0,
  hasSnapshot: false,
};
