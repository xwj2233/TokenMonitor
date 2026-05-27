import express from "express";
import path from "node:path";
import { addUsage, CodexIndexStore } from "./indexer.js";
import { summarizeCost } from "./pricing.js";
import type { IndexData, ProjectSummary, SessionRecord, TokenEvent, TokenUsage } from "./types.js";

type AppOptions = {
  store?: CodexIndexStore;
  serveStatic?: boolean;
};

type SessionFilters = {
  search: string;
  model: string;
  project: string;
  start: number | null;
  end: number | null;
};

const ZERO_USAGE: TokenUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: 0
};

function parseDate(value: unknown) {
  if (typeof value !== "string" || !value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

function rangeStart(range: unknown) {
  if (range !== "24h" && range !== "7d" && range !== "30d") {
    return null;
  }
  const now = Date.now();
  const days = range === "24h" ? 1 : range === "7d" ? 7 : 30;
  return now - days * 24 * 60 * 60 * 1000;
}

function getFilters(query: Record<string, unknown>): SessionFilters {
  return {
    search: typeof query.search === "string" ? query.search.trim().toLowerCase() : "",
    model: typeof query.model === "string" ? query.model.trim() : "",
    project: typeof query.project === "string" ? query.project.trim().toLowerCase() : "",
    start: parseDate(query.start) ?? rangeStart(query.range),
    end: parseDate(query.end)
  };
}

function inRange(timestamp: string, filters: SessionFilters) {
  const time = new Date(timestamp).getTime();
  if (filters.start !== null && time < filters.start) {
    return false;
  }
  if (filters.end !== null && time > filters.end) {
    return false;
  }
  return true;
}

function filterSessions(sessions: SessionRecord[], filters: SessionFilters) {
  return sessions.filter((session) => {
    if (!inRange(session.updatedAt, filters)) {
      return false;
    }
    if (filters.model && session.model !== filters.model) {
      return false;
    }
    if (filters.project && session.projectName.toLowerCase() !== filters.project && session.cwd.toLowerCase() !== filters.project) {
      return false;
    }
    if (filters.search) {
      const haystack = `${session.title} ${session.cwd} ${session.projectName} ${session.model}`.toLowerCase();
      if (!haystack.includes(filters.search)) {
        return false;
      }
    }
    return true;
  });
}

function aggregateProjects(sessions: SessionRecord[]): ProjectSummary[] {
  const map = new Map<string, ProjectSummary>();
  for (const session of sessions) {
    const key = (session.cwd || session.projectName).toLowerCase();
    const existing =
      map.get(key) ??
      ({
        cwd: session.cwd,
        projectName: session.projectName,
        sessionCount: 0,
        models: [],
        updatedAt: session.updatedAt,
        usage: { ...ZERO_USAGE }
      } satisfies ProjectSummary);

    existing.sessionCount += 1;
    existing.usage = addUsage(existing.usage, session.usage);
    if (session.model && !existing.models.includes(session.model)) {
      existing.models.push(session.model);
    }
    if (new Date(session.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
      existing.updatedAt = session.updatedAt;
    }
    map.set(key, existing);
  }
  return [...map.values()].sort((a, b) => b.usage.totalTokens - a.usage.totalTokens);
}

function aggregateUsage(sessions: SessionRecord[]) {
  return sessions.reduce((sum, session) => addUsage(sum, session.usage), { ...ZERO_USAGE });
}

function latestRateLimit(sessions: SessionRecord[]) {
  return sessions.find((session) => session.lastRateLimit)?.lastRateLimit ?? null;
}

function sortSessions(sessions: SessionRecord[], sort: string) {
  const sorted = [...sessions];
  if (sort === "tokens_asc") {
    return sorted.sort((a, b) => a.usage.totalTokens - b.usage.totalTokens);
  }
  if (sort === "updated_asc") {
    return sorted.sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
  }
  if (sort === "title") {
    return sorted.sort((a, b) => a.title.localeCompare(b.title));
  }
  if (sort === "project") {
    return sorted.sort((a, b) => a.projectName.localeCompare(b.projectName));
  }
  if (sort === "tokens_desc") {
    return sorted.sort((a, b) => b.usage.totalTokens - a.usage.totalTokens);
  }
  return sorted.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

function bucketKey(timestamp: string, granularity: string) {
  const date = new Date(timestamp);
  if (granularity === "hour") {
    date.setMinutes(0, 0, 0);
    return date.toISOString().slice(0, 13) + ":00";
  }
  date.setUTCHours(0, 0, 0, 0);
  return date.toISOString().slice(0, 10);
}

function aggregateTimeline(sessions: SessionRecord[], filters: SessionFilters, granularity: string) {
  const map = new Map<string, TokenUsage & { bucket: string }>();
  for (const session of sessions) {
    for (const event of session.events) {
      if (!inRange(event.timestamp, filters)) {
        continue;
      }
      const bucket = bucketKey(event.timestamp, granularity);
      const existing = map.get(bucket) ?? { bucket, ...ZERO_USAGE };
      map.set(bucket, { bucket, ...addUsage(existing, event.delta) });
    }
  }
  return [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}

function allModels(index: IndexData) {
  return [...new Set(index.sessions.map((session) => session.model).filter(Boolean))].sort();
}

function sessionView(session: SessionRecord) {
  const { events, ...rest } = session;
  return rest;
}

function escapeCsv(value: unknown) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sessionsToCsv(sessions: SessionRecord[]) {
  const header = [
    "id",
    "title",
    "projectName",
    "cwd",
    "model",
    "createdAt",
    "updatedAt",
    "inputTokens",
    "cachedInputTokens",
    "outputTokens",
    "reasoningOutputTokens",
    "totalTokens"
  ];
  const rows = sessions.map((session) => [
    session.id,
    session.title,
    session.projectName,
    session.cwd,
    session.model,
    session.createdAt,
    session.updatedAt,
    session.usage.inputTokens,
    session.usage.cachedInputTokens,
    session.usage.outputTokens,
    session.usage.reasoningOutputTokens,
    session.usage.totalTokens
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  const store = options.store ?? new CodexIndexStore();

  app.use(express.json());

  app.get("/api/status", async (_req, res, next) => {
    try {
      res.json(await store.status());
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/refresh", async (req, res, next) => {
    try {
      const index = await store.refresh({ force: req.query.force === "1" || req.body?.force === true });
      res.json({ ok: true, generatedAt: index.generatedAt, scannedFileCount: index.scannedFileCount });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/summary", async (req, res, next) => {
    try {
      const index = await store.getIndex();
      const filters = getFilters(req.query);
      const sessions = filterSessions(index.sessions, filters);
      const projects = aggregateProjects(sessions);
      res.json({
        generatedAt: index.generatedAt,
        codexHome: index.codexHome,
        scannedFileCount: index.scannedFileCount,
        parseErrors: index.parseErrors,
        sessionCount: sessions.length,
        projectCount: projects.length,
        usage: aggregateUsage(sessions),
        cost: summarizeCost(sessions),
        rateLimit: latestRateLimit(index.sessions),
        models: allModels(index)
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/projects", async (req, res, next) => {
    try {
      const index = await store.getIndex();
      const filters = getFilters(req.query);
      const sessions = filterSessions(index.sessions, filters);
      res.json({ data: aggregateProjects(sessions) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/sessions", async (req, res, next) => {
    try {
      const index = await store.getIndex();
      const filters = getFilters(req.query);
      const sort = typeof req.query.sort === "string" ? req.query.sort : "updated_desc";
      const page = Math.max(Number(req.query.page || 1), 1);
      const pageSize = Math.min(Math.max(Number(req.query.pageSize || 20), 1), 200);
      const sessions = sortSessions(filterSessions(index.sessions, filters), sort);
      const start = (page - 1) * pageSize;
      res.json({
        total: sessions.length,
        page,
        pageSize,
        data: sessions.slice(start, start + pageSize).map(sessionView)
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/timeline", async (req, res, next) => {
    try {
      const index = await store.getIndex();
      const filters = getFilters(req.query);
      const granularity = req.query.granularity === "hour" ? "hour" : "day";
      const sessions = filterSessions(index.sessions, filters);
      res.json({ data: aggregateTimeline(sessions, filters, granularity) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/export.csv", async (req, res, next) => {
    try {
      const index = await store.getIndex();
      const filters = getFilters(req.query);
      const sort = typeof req.query.sort === "string" ? req.query.sort : "updated_desc";
      const sessions = sortSessions(filterSessions(index.sessions, filters), sort);
      res.header("Content-Type", "text/csv; charset=utf-8");
      res.header("Content-Disposition", "attachment; filename=\"codex-token-sessions.csv\"");
      res.send("\uFEFF" + sessionsToCsv(sessions));
    } catch (error) {
      next(error);
    }
  });

  if (options.serveStatic !== false) {
    const staticDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(staticDir, "index.html"));
    });
  }

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = error instanceof Error ? error.message : "Unknown error";
    res.status(500).json({ error: message });
  });

  return app;
}
