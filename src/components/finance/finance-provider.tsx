"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FunctionsHttpError, type User } from "@supabase/supabase-js";
import type {
  AIInsightRequest,
  AIInsightResponse,
} from "@/lib/ai/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { applySyncBatch, pullSnapshot } from "@/lib/sync/repository";
import {
  EMPTY_SNAPSHOT,
  type ExpenseType,
  type FinanceSnapshot,
  type PendingConflict,
  type SyncConflict,
  type SyncEntity,
  type SyncOperation,
} from "@/lib/sync/types";

type ExpenseInput = {
  id?: string;
  categoryId: string | null;
  title: string;
  amount: number;
  date: string;
};

type IncomeInput = {
  id?: string;
  source: string;
  amount: number;
  date: string;
};

type CategoryInput = {
  id?: string;
  name: string;
  type: ExpenseType;
  monthlyBudget: number;
  effectiveFrom: string;
};

type FinanceContextValue = {
  user: User | null;
  snapshot: FinanceSnapshot;
  booting: boolean;
  syncing: boolean;
  online: boolean;
  status: string;
  error: string | null;
  pendingConflict: PendingConflict | null;
  askAI: (input: AIInsightRequest) => Promise<AIInsightResponse>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<string>;
  signOut: () => Promise<void>;
  refresh: (forceFull?: boolean) => Promise<boolean>;
  saveExpense: (input: ExpenseInput) => Promise<boolean>;
  saveIncome: (input: IncomeInput) => Promise<boolean>;
  saveCategory: (input: CategoryInput) => Promise<boolean>;
  saveCategoryBudgets: (
    updates: Record<string, number>, effectiveFrom: string,
  ) => Promise<boolean>;
  savePlannedIncome: (year: number, month: number, rupees: number) => Promise<boolean>;
  deleteEntity: (entity: SyncEntity, key: string) => Promise<boolean>;
  chooseConflict: (
    conflict: SyncConflict,
    decision: "local" | "cloud",
  ) => Promise<void>;
};

const FinanceContext = createContext<FinanceContextValue | null>(null);
const client = getSupabaseBrowserClient();

function friendlyError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "Something went wrong. Your confirmed information remains unchanged.";
}

function conflictID(conflict: SyncConflict): string {
  return `${conflict.entity}|${conflict.key}`;
}

function conflictStorageKey(userID: string): string {
  return `expenseTracker.v3.pendingConflict.${userID}`;
}

export function FinanceProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [snapshot, setSnapshot] = useState<FinanceSnapshot>(EMPTY_SNAPSHOT);
  const snapshotRef = useRef<FinanceSnapshot>(EMPTY_SNAPSHOT);
  const loadingUserRef = useRef<string | null>(null);
  const loadedUserRef = useRef<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine,
  );
  const [status, setStatus] = useState("Preparing your private workspace…");
  const [error, setError] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] =
    useState<PendingConflict | null>(null);

  const replaceSnapshot = useCallback((next: FinanceSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const persistConflict = useCallback(
    (userID: string, next: PendingConflict | null) => {
      setPendingConflict(next);
      const key = conflictStorageKey(userID);
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    },
    [],
  );

  const refresh = useCallback(
    async (forceFull = false) => {
      if (!navigator.onLine) {
        setOnline(false);
        setStatus("Offline — confirmed information remains available");
        return false;
      }
      setSyncing(true);
      setError(null);
      setStatus("Refreshing securely…");
      try {
        const next = await pullSnapshot(
          client,
          snapshotRef.current,
          forceFull,
        );
        replaceSnapshot(next);
        setStatus(`Synced at revision ${next.highWater}`);
        return true;
      } catch (caught) {
        const message = friendlyError(caught);
        setError(message);
        setStatus("Refresh paused");
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [replaceSnapshot],
  );

  const loadAuthenticatedUser = useCallback(
    async (nextUser: User) => {
      if (
        loadingUserRef.current === nextUser.id ||
        (snapshotRef.current.hasSnapshot && loadedUserRef.current === nextUser.id)
      ) {
        return;
      }
      loadingUserRef.current = nextUser.id;
      setUser(nextUser);
      const saved = localStorage.getItem(conflictStorageKey(nextUser.id));
      if (saved) {
        try {
          setPendingConflict(JSON.parse(saved) as PendingConflict);
        } catch {
          localStorage.removeItem(conflictStorageKey(nextUser.id));
        }
      }
      try {
        replaceSnapshot(EMPTY_SNAPSHOT);
        await refresh(true);
      } finally {
        if (snapshotRef.current.hasSnapshot) loadedUserRef.current = nextUser.id;
        loadingUserRef.current = null;
      }
    },
    [refresh, replaceSnapshot],
  );

  useEffect(() => {
    let active = true;
    const markOnline = () => {
      setOnline(true);
      setStatus("Connection restored — ready to sync");
      if (localStorage.getItem("montaire.autoSync") === "true") {
        void refresh();
      }
    };
    const markOffline = () => {
      setOnline(false);
      setStatus("Offline — confirmed information remains available");
    };
    const refreshWhenVisible = () => {
      if (
        document.visibilityState === "visible" &&
        localStorage.getItem("montaire.autoSync") === "true"
      ) {
        void refresh();
      }
    };
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    client.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      if (data.session?.user) await loadAuthenticatedUser(data.session.user);
      setBooting(false);
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        setUser(null);
        loadingUserRef.current = null;
        loadedUserRef.current = null;
        replaceSnapshot(EMPTY_SNAPSHOT);
        setPendingConflict(null);
        setStatus("Signed out");
      } else if (session?.user) {
        window.setTimeout(() => {
          if (active) void loadAuthenticatedUser(session.user);
        }, 0);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [loadAuthenticatedUser, refresh, replaceSnapshot]);

  const applyOperations = useCallback(
    async (
      operations: SyncOperation[],
      options: { allowPending?: boolean } = {},
    ): Promise<boolean> => {
      if (!user || !operations.length) return false;
      if (pendingConflict && !options.allowPending) {
        setStatus("Sync paused — resolve the existing conflict");
        return false;
      }
      if (!navigator.onLine) {
        setOnline(false);
        setStatus("Offline — this change was not uploaded");
        return false;
      }

      setSyncing(true);
      setError(null);
      setStatus("Protecting your changes…");
      try {
        const result = await applySyncBatch(client, operations);
        if (result.status === "conflict") {
          const next: PendingConflict = {
            conflicts: result.conflicts ?? [],
            operations,
            decisions: {},
            savedAt: new Date().toISOString(),
          };
          persistConflict(user.id, next);
          setStatus(
            `Sync paused — ${next.conflicts.length} decision${next.conflicts.length === 1 ? "" : "s"} required`,
          );
          return false;
        }
        const next = await pullSnapshot(client, snapshotRef.current);
        replaceSnapshot(next);
        setStatus(`Synced at revision ${next.highWater}`);
        return true;
      } catch (caught) {
        const message = friendlyError(caught);
        setError(message);
        setStatus("Change not uploaded");
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [pendingConflict, persistConflict, replaceSnapshot, user],
  );

  const chooseConflict = useCallback(
    async (conflict: SyncConflict, decision: "local" | "cloud") => {
      if (!pendingConflict || !user) return;
      const next: PendingConflict = {
        ...pendingConflict,
        decisions: {
          ...pendingConflict.decisions,
          [conflictID(conflict)]: decision,
        },
      };
      persistConflict(user.id, next);
      if (Object.keys(next.decisions).length !== next.conflicts.length) return;

      const cloudIDs = new Set(
        Object.entries(next.decisions)
          .filter(([, selected]) => selected === "cloud")
          .map(([id]) => id),
      );
      const revisions = Object.fromEntries(
        next.conflicts.map((item) => [
          conflictID(item),
          item.actual_revision,
        ]),
      );
      const retry = next.operations
        .filter(
          (operation) =>
            !cloudIDs.has(`${operation.entity}|${operation.key}`),
        )
        .map((operation) => ({
          ...operation,
          base_revision:
            revisions[`${operation.entity}|${operation.key}`] ??
            operation.base_revision,
        }));

      if (retry.length) {
        const applied = await applyOperations(retry, { allowPending: true });
        if (!applied) return;
      }
      persistConflict(user.id, null);
      await refresh(true);
      setStatus("Conflict decisions synced");
    },
    [applyOperations, pendingConflict, persistConflict, refresh, user],
  );

  const saveExpense = useCallback(
    async (input: ExpenseInput) => {
      const existing = input.id
        ? snapshotRef.current.expenses.find((row) => row.id === input.id)
        : undefined;
      const category = input.categoryId
        ? snapshotRef.current.categories.find(
            (row) => row.id === input.categoryId,
          )
        : undefined;
      return applyOperations([
        {
          entity: "expense",
          action: "upsert",
          key: input.id ?? crypto.randomUUID(),
          base_revision: existing?.revision ?? 0,
          row: {
            category_id: category?.id ?? existing?.category_id ?? null,
            category_name: category?.name ?? existing?.category_name ?? null,
            expense_type: category?.type ?? existing?.expense_type ?? "variable",
            title: input.title.trim() || category?.name || "Expense",
            notes: input.title.trim(),
            amount_cents: Math.round(input.amount * 100),
            spent_on: input.date,
            updated_at: new Date().toISOString(),
          },
        },
      ]);
    },
    [applyOperations],
  );

  const saveIncome = useCallback(
    async (input: IncomeInput) => {
      const existing = input.id
        ? snapshotRef.current.incomes.find((row) => row.id === input.id)
        : undefined;
      return applyOperations([
        {
          entity: "income",
          action: "upsert",
          key: input.id ?? crypto.randomUUID(),
          base_revision: existing?.revision ?? 0,
          row: {
            source: input.source.trim() || "Income",
            notes: input.source.trim(),
            amount_cents: Math.round(input.amount * 100),
            received_on: input.date,
            updated_at: new Date().toISOString(),
          },
        },
      ]);
    },
    [applyOperations],
  );

  const saveCategory = useCallback(
    async (input: CategoryInput) => {
      const existing = input.id
        ? snapshotRef.current.categories.find((row) => row.id === input.id)
        : undefined;
      if (input.id && !existing) return false;

      const amountCents = Math.round(input.monthlyBudget * 100);
      const versions = existing
        ? [...(existing.budget_versions ?? [])].sort((left, right) =>
            left.effective_from.localeCompare(right.effective_from),
          )
        : [{ effective_from: "1900-01-01", budget_cents: amountCents }];
      if (existing) {
        const effectiveBudget = versions
          .filter((version) => version.effective_from <= input.effectiveFrom)
          .at(-1)?.budget_cents ?? existing.monthly_budget_cents;
        if (effectiveBudget !== amountCents) {
          const matchingIndex = versions.findIndex(
            (version) => version.effective_from === input.effectiveFrom,
          );
          const nextVersion = {
            effective_from: input.effectiveFrom,
            budget_cents: amountCents,
          };
          if (matchingIndex >= 0) versions[matchingIndex] = nextVersion;
          else versions.push(nextVersion);
          versions.sort((left, right) =>
            left.effective_from.localeCompare(right.effective_from),
          );
        }
      }

      const today = new Date();
      const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
      const activeBudget = versions
        .filter((version) => version.effective_from <= currentMonth)
        .at(-1)?.budget_cents ?? amountCents;
      const nextSortOrder = snapshotRef.current.categories.reduce(
        (highest, category) => Math.max(highest, category.sort_order),
        -1,
      ) + 1;
      return applyOperations([
        {
          entity: "category",
          action: "upsert",
          key: existing?.id ?? crypto.randomUUID(),
          base_revision: existing?.revision ?? 0,
          row: {
            name: input.name.trim(),
            type: input.type,
            monthly_budget_cents: activeBudget,
            budget_versions: versions,
            sort_order: existing?.sort_order ?? nextSortOrder,
            is_default: existing?.is_default ?? false,
            updated_at: new Date().toISOString(),
          },
        },
      ]);
    },
    [applyOperations],
  );

  const saveCategoryBudgets = useCallback(
    async (updates: Record<string, number>, effectiveFrom: string) => {
      const operations: SyncOperation[] = [];
      for (const [categoryID, rupees] of Object.entries(updates)) {
        const category = snapshotRef.current.categories.find(
          (row) => row.id === categoryID,
        );
        if (!category) continue;
        const amountCents = Math.round(rupees * 100);
        const originalVersions = [...(category.budget_versions ?? [])]
          .sort((left, right) => left.effective_from.localeCompare(right.effective_from));
        const effectiveBudget = originalVersions
          .filter((version) => version.effective_from <= effectiveFrom)
          .at(-1)?.budget_cents ?? category.monthly_budget_cents;
        if (effectiveBudget === amountCents) continue;
        const versions = originalVersions
          .filter((version) => version.effective_from !== effectiveFrom);
        versions.push({
          effective_from: effectiveFrom,
          budget_cents: amountCents,
        });
        versions.sort((left, right) => left.effective_from.localeCompare(right.effective_from));
        const today = new Date();
        const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
        const active = versions.filter((version) => version.effective_from <= currentMonth).at(-1);
        operations.push({
          entity: "category",
          action: "upsert",
          key: category.id,
          base_revision: category.revision ?? 0,
          row: {
            name: category.name,
            type: category.type,
            monthly_budget_cents: active?.budget_cents ?? category.monthly_budget_cents,
            budget_versions: versions,
            sort_order: category.sort_order,
            is_default: category.is_default,
            updated_at: new Date().toISOString(),
          },
        });
      }
      if (!operations.length) return false;
      return applyOperations(operations);
    },
    [applyOperations],
  );

  const savePlannedIncome = useCallback(
    async (year: number, month: number, rupees: number) => {
      if (!user) return false;
      const existing = snapshotRef.current.plans.find(
        (row) => row.year === year && row.month === month,
      );
      return applyOperations([
        {
          entity: "monthly_plan",
          action: "upsert",
          key: `${user.id}:${year}-${String(month).padStart(2, "0")}`,
          base_revision: existing?.revision ?? 0,
          row: {
            year,
            month,
            planned_income_cents: Math.round(rupees * 100),
            updated_at: new Date().toISOString(),
          },
        },
      ]);
    },
    [applyOperations, user],
  );

  const deleteEntity = useCallback(
    async (entity: SyncEntity, key: string) => {
      const row =
        entity === "expense"
          ? snapshotRef.current.expenses.find((item) => item.id === key)
          : entity === "income"
            ? snapshotRef.current.incomes.find((item) => item.id === key)
            : entity === "category"
              ? snapshotRef.current.categories.find((item) => item.id === key)
              : undefined;
      return applyOperations([
        {
          entity,
          action: "delete",
          key,
          base_revision: row?.revision ?? 0,
          row: null,
        },
      ]);
    },
    [applyOperations],
  );

  const askAI = useCallback(
    async (input: AIInsightRequest): Promise<AIInsightResponse> => {
      if (!user) throw new Error("Sign in to use private AI insights.");
      if (!navigator.onLine) {
        throw new Error("Reconnect to request a private AI insight.");
      }

      const { data, error: functionError } =
        await client.functions.invoke<AIInsightResponse>("expense-ai-chat", {
          body: {
            message: input.message.trim(),
            selectedMonth: input.selectedMonth,
            history: input.history.slice(-12),
          },
        });

      if (functionError) {
        if (functionError instanceof FunctionsHttpError) {
          const payload = (await functionError.context
            .clone()
            .json()
            .catch(() => null)) as { error?: unknown } | null;
          if (typeof payload?.error === "string") {
            throw new Error(payload.error);
          }
        }
        throw new Error("The private assistant is temporarily unavailable.");
      }
      if (!data?.answer?.trim()) {
        throw new Error("The private assistant returned no briefing.");
      }
      return data;
    },
    [user],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    const { error: authError } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (authError) throw authError;
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const { data, error: authError } = await client.auth.signUp({
      email,
      password,
    });
    if (authError) throw authError;
    return data.session
      ? "Account created and signed in."
      : "Check your email to verify the account, then sign in.";
  }, []);

  const signOut = useCallback(async () => {
    await client.auth.signOut();
  }, []);

  const value = useMemo<FinanceContextValue>(
    () => ({
      user,
      snapshot,
      booting,
      syncing,
      online,
      status,
      error,
      pendingConflict,
      askAI,
      signIn,
      signUp,
      signOut,
      refresh,
      saveExpense,
      saveIncome,
      saveCategory,
      saveCategoryBudgets,
      savePlannedIncome,
      deleteEntity,
      chooseConflict,
    }),
    [
      booting,
      askAI,
      chooseConflict,
      deleteEntity,
      error,
      online,
      pendingConflict,
      refresh,
      saveCategory,
      saveCategoryBudgets,
      saveExpense,
      saveIncome,
      savePlannedIncome,
      signIn,
      signOut,
      signUp,
      snapshot,
      status,
      syncing,
      user,
    ],
  );

  return (
    <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>
  );
}

export function useFinance(): FinanceContextValue {
  const value = useContext(FinanceContext);
  if (!value) throw new Error("useFinance must be used inside FinanceProvider.");
  return value;
}
