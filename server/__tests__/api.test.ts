import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { CodexIndexStore } from "../indexer.js";
import { makeCodexFixture, record, token, writeJsonl } from "./fixtures.js";

describe("API", () => {
  it("aggregates totals by project, filters sessions, and exports CSV", async () => {
    const { root, codexHome } = await makeCodexFixture();
    await writeJsonl(path.join(codexHome, "session_index.jsonl"), [
      JSON.stringify({ id: "thread-a", thread_name: "Project Alpha work" }),
      JSON.stringify({ id: "thread-b", thread_name: "Project Beta work" })
    ]);
    await writeJsonl(path.join(codexHome, "sessions", "2026", "05", "26", "rollout-a.jsonl"), [
      record("session_meta", {
        id: "thread-a",
        cwd: "C:\\Repo\\Alpha",
        model: "gpt-5.5",
        timestamp: "2026-05-26T08:00:00.000Z"
      }),
      token(100, 80, 20, 10, 2, "2026-05-26T09:00:00.000Z"),
      token(150, 120, 30, 20, 4, "2026-05-26T10:00:00.000Z")
    ]);
    await writeJsonl(path.join(codexHome, "sessions", "2026", "05", "26", "rollout-b.jsonl"), [
      record("session_meta", {
        id: "thread-b",
        cwd: "C:\\Repo\\Beta",
        model: "gpt-5.5",
        timestamp: "2026-05-25T08:00:00.000Z"
      }),
      token(40, 30, 10, 0, 0, "2026-05-25T09:00:00.000Z")
    ]);

    const store = new CodexIndexStore(codexHome, path.join(root, "data"));
    const app = createApp({ store, serveStatic: false });

    const summary = await request(app).get("/api/summary?range=all").expect(200);
    expect(summary.body.usage.totalTokens).toBe(190);
    expect(summary.body.projectCount).toBe(2);
    expect(summary.body.cost.totalUsd).toBeGreaterThan(0);
    expect(summary.body.cost.pricedSessionCount).toBe(2);

    const projects = await request(app).get("/api/projects?range=all").expect(200);
    expect(projects.body.data[0].projectName).toBe("Alpha");
    expect(projects.body.data[0].usage.totalTokens).toBe(150);

    const sessions = await request(app).get("/api/sessions?range=all&search=beta").expect(200);
    expect(sessions.body.total).toBe(1);
    expect(sessions.body.data[0].projectName).toBe("Beta");

    const timeline = await request(app).get("/api/timeline?range=all&granularity=day").expect(200);
    expect(timeline.body.data.reduce((sum: number, item: { totalTokens: number }) => sum + item.totalTokens, 0)).toBe(190);

    const csv = await request(app).get("/api/export.csv?range=all").expect(200);
    expect(csv.text).toContain("Project Alpha work");
    expect(csv.text).toContain("totalTokens");
  });
});
