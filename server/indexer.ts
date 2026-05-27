import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type {
  FileCacheEntry,
  IndexCache,
  IndexData,
  RateLimitSnapshot,
  SessionRecord,
  TokenEvent,
  TokenUsage
} from "./types.js";

const CACHE_VERSION = 1;
const ZERO_USAGE: TokenUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: 0
};

type RawTokenUsage = {
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
  reasoning_output_tokens?: number;
  total_tokens?: number;
};

type BuildOptions = {
  force?: boolean;
};

export function defaultCodexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
}

export function normalizeWindowsPath(value: string | undefined | null) {
  if (!value) {
    return "";
  }
  const withoutPrefix = value.replace(/^\\\\\?\\/, "").replace(/[\\/]+$/, "");
  const unified = /^[a-zA-Z]:[\\/]/.test(withoutPrefix) ? withoutPrefix.replace(/\//g, "\\") : withoutPrefix;
  return unified.replace(/^([a-z]):/, (_match, drive: string) => `${drive.toUpperCase()}:`);
}

export function projectNameFromCwd(cwd: string) {
  const normalized = normalizeWindowsPath(cwd);
  if (!normalized) {
    return "Unknown Project";
  }
  const parts = normalized.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) || normalized;
}

export function toUsage(raw: RawTokenUsage | undefined | null): TokenUsage {
  return {
    inputTokens: Number(raw?.input_tokens || 0),
    cachedInputTokens: Number(raw?.cached_input_tokens || 0),
    outputTokens: Number(raw?.output_tokens || 0),
    reasoningOutputTokens: Number(raw?.reasoning_output_tokens || 0),
    totalTokens: Number(raw?.total_tokens || 0)
  };
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningOutputTokens: a.reasoningOutputTokens + b.reasoningOutputTokens,
    totalTokens: a.totalTokens + b.totalTokens
  };
}

function usageDelta(previous: TokenUsage, current: TokenUsage): TokenUsage {
  return {
    inputTokens: Math.max(current.inputTokens - previous.inputTokens, 0),
    cachedInputTokens: Math.max(current.cachedInputTokens - previous.cachedInputTokens, 0),
    outputTokens: Math.max(current.outputTokens - previous.outputTokens, 0),
    reasoningOutputTokens: Math.max(current.reasoningOutputTokens - previous.reasoningOutputTokens, 0),
    totalTokens: Math.max(current.totalTokens - previous.totalTokens, 0)
  };
}

function latestIso(a: string, b: string) {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

function createEmptySession(filePath: string): SessionRecord {
  const now = new Date(0).toISOString();
  return {
    id: path.basename(filePath, ".jsonl"),
    title: "",
    cwd: "",
    projectName: "Unknown Project",
    model: "",
    source: "",
    threadSource: "",
    createdAt: now,
    updatedAt: now,
    usage: { ...ZERO_USAGE },
    eventCount: 0,
    lastRateLimit: null,
    sourceFile: filePath,
    parseErrors: 0,
    events: []
  };
}

function cloneSession(session: SessionRecord): SessionRecord {
  return {
    ...session,
    usage: { ...session.usage },
    lastRateLimit: session.lastRateLimit ? { ...session.lastRateLimit } : null,
    events: session.events.map((event) => ({
      ...event,
      delta: { ...event.delta },
      cumulative: { ...event.cumulative }
    }))
  };
}

function applyMeta(session: SessionRecord, payload: Record<string, unknown>, timestamp: string) {
  const id = typeof payload.id === "string" ? payload.id : "";
  const cwd = typeof payload.cwd === "string" ? payload.cwd : "";
  const model = typeof payload.model === "string" ? payload.model : "";
  const source = typeof payload.source === "string" ? payload.source : "";
  const threadSource = typeof payload.thread_source === "string" ? payload.thread_source : "";
  const createdAt = typeof payload.timestamp === "string" ? payload.timestamp : timestamp;

  if (id) {
    session.id = id;
  }
  if (cwd) {
    session.cwd = normalizeWindowsPath(cwd);
    session.projectName = projectNameFromCwd(cwd);
  }
  if (model) {
    session.model = model;
  }
  if (source) {
    session.source = source;
  }
  if (threadSource) {
    session.threadSource = threadSource;
  }
  if (createdAt) {
    session.createdAt = createdAt;
  }
  session.updatedAt = latestIso(session.updatedAt, timestamp);
}

function applyTurnContext(session: SessionRecord, payload: Record<string, unknown>, timestamp: string) {
  const cwd = typeof payload.cwd === "string" ? payload.cwd : "";
  const model = typeof payload.model === "string" ? payload.model : "";
  if (cwd && !session.cwd) {
    session.cwd = normalizeWindowsPath(cwd);
    session.projectName = projectNameFromCwd(cwd);
  }
  if (model && !session.model) {
    session.model = model;
  }
  session.updatedAt = latestIso(session.updatedAt, timestamp);
}

function applyUserTitle(session: SessionRecord, payload: Record<string, unknown>) {
  if (session.title) {
    return;
  }
  const role = payload.role;
  if (role !== "user") {
    return;
  }
  const content = payload.content;
  if (!Array.isArray(content)) {
    return;
  }
  const text = content
    .map((part) => {
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .join(" ")
    .trim();
  if (text) {
    session.title = text.slice(0, 120);
  }
}

function parseRateLimit(payload: Record<string, unknown>): RateLimitSnapshot | null {
  const rateLimits = payload.rate_limits;
  if (!rateLimits || typeof rateLimits !== "object") {
    return null;
  }
  const limits = rateLimits as Record<string, unknown>;
  const primary = limits.primary && typeof limits.primary === "object" ? (limits.primary as Record<string, unknown>) : {};
  const secondary =
    limits.secondary && typeof limits.secondary === "object" ? (limits.secondary as Record<string, unknown>) : {};
  return {
    primaryUsedPercent: typeof primary.used_percent === "number" ? primary.used_percent : null,
    primaryWindowMinutes: typeof primary.window_minutes === "number" ? primary.window_minutes : null,
    primaryResetsAt: typeof primary.resets_at === "number" ? primary.resets_at : null,
    secondaryUsedPercent: typeof secondary.used_percent === "number" ? secondary.used_percent : null,
    secondaryWindowMinutes: typeof secondary.window_minutes === "number" ? secondary.window_minutes : null,
    secondaryResetsAt: typeof secondary.resets_at === "number" ? secondary.resets_at : null,
    planType: typeof limits.plan_type === "string" ? limits.plan_type : null
  };
}

function applyTokenCount(session: SessionRecord, payload: Record<string, unknown>, timestamp: string) {
  const rateLimit = parseRateLimit(payload);
  if (rateLimit) {
    session.lastRateLimit = rateLimit;
  }

  const info = payload.info;
  if (!info || typeof info !== "object") {
    session.updatedAt = latestIso(session.updatedAt, timestamp);
    return;
  }

  const usage = toUsage((info as Record<string, unknown>).total_token_usage as RawTokenUsage | undefined);
  const delta = usageDelta(session.usage, usage);
  session.usage = usage;
  session.eventCount += 1;
  session.updatedAt = latestIso(session.updatedAt, timestamp);

  if (delta.totalTokens > 0 || delta.inputTokens > 0 || delta.outputTokens > 0) {
    session.events.push({
      timestamp,
      delta,
      cumulative: usage
    });
  }
}

function applyRecord(session: SessionRecord, record: Record<string, unknown>) {
  const type = record.type;
  const timestamp = typeof record.timestamp === "string" ? record.timestamp : new Date(0).toISOString();
  const payload = record.payload && typeof record.payload === "object" ? (record.payload as Record<string, unknown>) : {};

  if (type === "session_meta") {
    applyMeta(session, payload, timestamp);
  } else if (type === "turn_context") {
    applyTurnContext(session, payload, timestamp);
  } else if (type === "response_item") {
    const responsePayload = payload.payload && typeof payload.payload === "object" ? payload.payload : payload;
    applyUserTitle(session, responsePayload as Record<string, unknown>);
    session.updatedAt = latestIso(session.updatedAt, timestamp);
  } else if (type === "event_msg") {
    if (payload.type === "token_count") {
      applyTokenCount(session, payload, timestamp);
    } else {
      session.updatedAt = latestIso(session.updatedAt, timestamp);
    }
  }
}

async function readJsonlIntoSession(filePath: string, session: SessionRecord, startOffset: number) {
  const stream = fs.createReadStream(filePath, { encoding: "utf8", start: startOffset });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) {
      continue;
    }
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      applyRecord(session, record);
    } catch {
      session.parseErrors += 1;
    }
  }
}

async function walkJsonlFiles(root: string): Promise<string[]> {
  const output: string[] = [];
  async function walk(current: string) {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
          output.push(fullPath);
        }
      })
    );
  }

  await walk(root);
  return output;
}

async function discoverLogFiles(codexHome: string) {
  const roots = [path.join(codexHome, "sessions"), path.join(codexHome, "archived_sessions")];
  const nested = await Promise.all(roots.map((root) => walkJsonlFiles(root)));
  return nested.flat().sort();
}

async function readSessionIndex(codexHome: string): Promise<Map<string, string>> {
  const indexPath = path.join(codexHome, "session_index.jsonl");
  const titles = new Map<string, string>();
  try {
    const stream = fs.createReadStream(indexPath, { encoding: "utf8" });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) {
        continue;
      }
      try {
        const record = JSON.parse(line) as { id?: string; thread_name?: string };
        if (record.id && record.thread_name) {
          titles.set(record.id, record.thread_name);
        }
      } catch {
        // Ignore damaged index lines. Session JSONL remains the source of truth.
      }
    }
  } catch {
    return titles;
  }
  return titles;
}

async function loadCache(cachePath: string, codexHome: string): Promise<IndexCache> {
  try {
    const raw = await fsp.readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw) as IndexCache;
    if (parsed.version === CACHE_VERSION && parsed.codexHome === codexHome && parsed.files) {
      return parsed;
    }
  } catch {
    // A missing or old cache just means a full scan.
  }
  return {
    version: CACHE_VERSION,
    codexHome,
    updatedAt: new Date(0).toISOString(),
    files: {}
  };
}

async function saveCache(cachePath: string, cache: IndexCache) {
  await fsp.mkdir(path.dirname(cachePath), { recursive: true });
  const tempPath = `${cachePath}.tmp`;
  await fsp.writeFile(tempPath, JSON.stringify(cache, null, 2), "utf8");
  await fsp.rename(tempPath, cachePath);
}

async function parseFile(filePath: string, cached: FileCacheEntry | undefined, force: boolean): Promise<FileCacheEntry> {
  const stat = await fsp.stat(filePath);
  const unchanged = cached && !force && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs;
  if (unchanged) {
    return cached;
  }

  const canReadAppend =
    cached && !force && cached.offset > 0 && stat.size >= cached.offset && stat.size > cached.size;
  const session = canReadAppend ? cloneSession(cached.session) : createEmptySession(filePath);
  const startOffset = canReadAppend ? cached.offset : 0;

  await readJsonlIntoSession(filePath, session, startOffset);

  if (!session.cwd) {
    session.projectName = "Unknown Project";
  }
  if (!session.title) {
    session.title = session.id;
  }

  return {
    filePath,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    offset: stat.size,
    session
  };
}

export class CodexIndexStore {
  private current: IndexData | null = null;
  private scanPromise: Promise<IndexData> | null = null;

  constructor(
    private readonly codexHome = defaultCodexHome(),
    private readonly cacheDir = path.resolve("data")
  ) {}

  get cachePath() {
    return path.join(this.cacheDir, "token-index-cache.json");
  }

  async getIndex(options: BuildOptions = {}) {
    if (this.current && !options.force) {
      return this.current;
    }
    return this.refresh(options);
  }

  async refresh(options: BuildOptions = {}) {
    if (this.scanPromise) {
      return this.scanPromise;
    }
    this.scanPromise = this.build(options).finally(() => {
      this.scanPromise = null;
    });
    return this.scanPromise;
  }

  async status() {
    return {
      codexHome: this.codexHome,
      cachePath: this.cachePath,
      hasIndex: Boolean(this.current),
      isScanning: Boolean(this.scanPromise),
      generatedAt: this.current?.generatedAt ?? null,
      scannedFileCount: this.current?.scannedFileCount ?? 0,
      sessionCount: this.current?.sessions.length ?? 0,
      parseErrors: this.current?.parseErrors ?? 0
    };
  }

  private async build(options: BuildOptions): Promise<IndexData> {
    const cache = await loadCache(this.cachePath, this.codexHome);
    const files = await discoverLogFiles(this.codexHome);
    const titles = await readSessionIndex(this.codexHome);
    const nextFiles: Record<string, FileCacheEntry> = {};

    for (const filePath of files) {
      const entry = await parseFile(filePath, cache.files[filePath], Boolean(options.force));
      const indexedTitle = titles.get(entry.session.id);
      if (indexedTitle) {
        entry.session.title = indexedTitle;
      }
      nextFiles[filePath] = entry;
    }

    const sessions = Object.values(nextFiles)
      .map((entry) => entry.session)
      .filter((session) => session.usage.totalTokens > 0 || session.eventCount > 0)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    const generatedAt = new Date().toISOString();
    const nextCache: IndexCache = {
      version: CACHE_VERSION,
      codexHome: this.codexHome,
      updatedAt: generatedAt,
      files: nextFiles
    };
    await saveCache(this.cachePath, nextCache);

    this.current = {
      generatedAt,
      codexHome: this.codexHome,
      cachePath: this.cachePath,
      scannedFileCount: files.length,
      sessions,
      parseErrors: sessions.reduce((sum, session) => sum + session.parseErrors, 0)
    };
    return this.current;
  }
}
