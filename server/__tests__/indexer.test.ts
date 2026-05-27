import fsp from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CodexIndexStore, normalizeWindowsPath } from "../indexer.js";
import { appendJsonl, makeCodexFixture, record, token, writeJsonl } from "./fixtures.js";

describe("CodexIndexStore", () => {
  it("normalizes Windows extended paths", () => {
    expect(normalizeWindowsPath("\\\\?\\C:\\Users\\x1506\\Desktop\\Code\\codexMonitor\\")).toBe(
      "C:\\Users\\x1506\\Desktop\\Code\\codexMonitor"
    );
    expect(normalizeWindowsPath("c:/Users/x1506/Desktop/Code/codexMonitor")).toBe(
      "C:\\Users\\x1506\\Desktop\\Code\\codexMonitor"
    );
  });

  it("keeps only the latest cumulative token usage per session", async () => {
    const { root, codexHome } = await makeCodexFixture();
    const cacheDir = path.join(root, "data");
    const file = path.join(codexHome, "sessions", "2026", "05", "26", "rollout-a.jsonl");
    await writeJsonl(file, [
      record("session_meta", {
        id: "thread-a",
        cwd: "\\\\?\\C:\\Users\\x1506\\Desktop\\Code\\codexMonitor",
        model: "gpt-5.5",
        source: "vscode",
        thread_source: "user",
        timestamp: "2026-05-26T09:00:00.000Z"
      }),
      record("event_msg", { type: "token_count", info: null }),
      token(100, 80, 20, 30, 5, "2026-05-26T10:01:00.000Z"),
      token(100, 80, 20, 30, 5, "2026-05-26T10:02:00.000Z"),
      token(160, 120, 40, 50, 10, "2026-05-26T10:03:00.000Z")
    ]);

    const index = await new CodexIndexStore(codexHome, cacheDir).refresh();
    expect(index.sessions).toHaveLength(1);
    expect(index.sessions[0].usage.totalTokens).toBe(160);
    expect(index.sessions[0].projectName).toBe("codexMonitor");
    expect(index.sessions[0].events.map((event) => event.delta.totalTokens)).toEqual([100, 60]);
  });

  it("increments from the cached file offset when a session log is appended", async () => {
    const { root, codexHome } = await makeCodexFixture();
    const cacheDir = path.join(root, "data");
    const file = path.join(codexHome, "sessions", "2026", "05", "26", "rollout-b.jsonl");
    await writeJsonl(file, [
      record("session_meta", {
        id: "thread-b",
        cwd: "C:\\Work\\ProjectB",
        model: "gpt-5.5",
        timestamp: "2026-05-26T09:00:00.000Z"
      }),
      token(50, 40, 10, 5, 0, "2026-05-26T10:00:00.000Z")
    ]);

    const store = new CodexIndexStore(codexHome, cacheDir);
    const first = await store.refresh();
    expect(first.sessions[0].usage.totalTokens).toBe(50);

    await appendJsonl(file, [token(125, 100, 25, 10, 4, "2026-05-26T11:00:00.000Z")]);
    const second = await store.refresh();
    expect(second.sessions[0].usage.totalTokens).toBe(125);
    expect(second.sessions[0].events.map((event) => event.delta.totalTokens)).toEqual([50, 75]);

    const cache = JSON.parse(await fsp.readFile(path.join(cacheDir, "token-index-cache.json"), "utf8"));
    expect(cache.files[file].offset).toBeGreaterThan(0);
  });

  it("reads archived sessions and handles missing cwd as Unknown Project", async () => {
    const { root, codexHome } = await makeCodexFixture();
    const file = path.join(codexHome, "archived_sessions", "rollout-archived.jsonl");
    await writeJsonl(file, [
      record("session_meta", { id: "archived-a", model: "gpt-5.5", timestamp: "2026-05-20T09:00:00.000Z" }),
      token(90, 70, 20, 0, 0, "2026-05-20T10:00:00.000Z")
    ]);

    const index = await new CodexIndexStore(codexHome, path.join(root, "data")).refresh();
    expect(index.sessions).toHaveLength(1);
    expect(index.sessions[0].projectName).toBe("Unknown Project");
    expect(index.sessions[0].sourceFile).toContain("archived_sessions");
  });
});
