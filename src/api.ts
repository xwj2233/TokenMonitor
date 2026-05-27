export type TokenUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
};

export type RateLimitSnapshot = {
  primaryUsedPercent: number | null;
  primaryWindowMinutes: number | null;
  primaryResetsAt: number | null;
  secondaryUsedPercent: number | null;
  secondaryWindowMinutes: number | null;
  secondaryResetsAt: number | null;
  planType: string | null;
};

export type Summary = {
  generatedAt: string;
  codexHome: string;
  scannedFileCount: number;
  parseErrors: number;
  sessionCount: number;
  projectCount: number;
  usage: TokenUsage;
  cost: {
    totalUsd: number;
    inputUsd: number;
    cachedInputUsd: number;
    outputUsd: number;
    pricedSessionCount: number;
    fallbackSessionCount: number;
    unknownSessionCount: number;
    currency: "USD";
    label: string;
  };
  rateLimit: RateLimitSnapshot | null;
  models: string[];
};

export type ProjectSummary = {
  cwd: string;
  projectName: string;
  sessionCount: number;
  models: string[];
  updatedAt: string;
  usage: TokenUsage;
};

export type SessionRow = {
  id: string;
  title: string;
  cwd: string;
  projectName: string;
  model: string;
  source: string;
  threadSource: string;
  createdAt: string;
  updatedAt: string;
  usage: TokenUsage;
  eventCount: number;
  parseErrors: number;
};

export type TimelinePoint = TokenUsage & {
  bucket: string;
};

export type QueryState = {
  range: string;
  search: string;
  model: string;
  sort: string;
  granularity: string;
  page: number;
  pageSize: number;
};

function params(query: Partial<QueryState>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "" && value !== "all") {
      search.set(key, String(value));
    }
  }
  return search.toString();
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

export const api = {
  summary: (query: Partial<QueryState>) => getJson<Summary>(`/api/summary?${params(query)}`),
  projects: (query: Partial<QueryState>) => getJson<{ data: ProjectSummary[] }>(`/api/projects?${params(query)}`),
  sessions: (query: Partial<QueryState>) =>
    getJson<{ total: number; page: number; pageSize: number; data: SessionRow[] }>(`/api/sessions?${params(query)}`),
  timeline: (query: Partial<QueryState>) =>
    getJson<{ data: TimelinePoint[] }>(`/api/timeline?${params(query)}`),
  refresh: async (force = false) => {
    const response = await fetch(`/api/refresh${force ? "?force=1" : ""}`, { method: "POST" });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json();
  },
  exportUrl: (query: Partial<QueryState>) => `/api/export.csv?${params(query)}`
};
