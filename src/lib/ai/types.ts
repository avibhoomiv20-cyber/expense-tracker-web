export type AIChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AIInsightRequest = {
  message: string;
  selectedMonth: string;
  history: AIChatMessage[];
};

export type AIInsightResponse = {
  answer: string;
  sourceSummary: {
    incomeRecords: number;
    expenseRecords: number;
    categoryGroups: number;
  };
  usage: {
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
  } | null;
};
