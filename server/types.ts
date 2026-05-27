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

export type TokenEvent = {
  timestamp: string;
  delta: TokenUsage;
  cumulative: TokenUsage;
};

export type SessionRecord = {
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
  lastRateLimit: RateLimitSnapshot | null;
  sourceFile: string;
  parseErrors: number;
  events: TokenEvent[];
};

export type FileCacheEntry = {
  filePath: string;
  size: number;
  mtimeMs: number;
  offset: number;
  session: SessionRecord;
};

export type IndexCache = {
  version: number;
  codexHome: string;
  updatedAt: string;
  files: Record<string, FileCacheEntry>;
};

export type IndexData = {
  generatedAt: string;
  codexHome: string;
  cachePath: string;
  scannedFileCount: number;
  sessions: SessionRecord[];
  parseErrors: number;
};

export type ProjectSummary = {
  cwd: string;
  projectName: string;
  sessionCount: number;
  models: string[];
  updatedAt: string;
  usage: TokenUsage;
};
