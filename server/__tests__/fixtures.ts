import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function makeCodexFixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "codex-token-monitor-"));
  const codexHome = path.join(root, ".codex");
  await fsp.mkdir(path.join(codexHome, "sessions", "2026", "05", "26"), { recursive: true });
  await fsp.mkdir(path.join(codexHome, "archived_sessions"), { recursive: true });
  return { root, codexHome };
}

export function record(type: string, payload: unknown, timestamp = "2026-05-26T10:00:00.000Z") {
  return JSON.stringify({ timestamp, type, payload });
}

export function token(
  total: number,
  input = total - 10,
  output = 10,
  cached = 0,
  reasoning = 0,
  timestamp = "2026-05-26T10:01:00.000Z"
) {
  return record(
    "event_msg",
    {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
          reasoning_output_tokens: reasoning,
          total_tokens: total
        }
      },
      rate_limits: {
        primary: { used_percent: 8, window_minutes: 300, resets_at: 1779821101 },
        secondary: { used_percent: 26, window_minutes: 10080, resets_at: 1780176297 },
        plan_type: "prolite"
      }
    },
    timestamp
  );
}

export async function writeJsonl(filePath: string, lines: string[]) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, lines.join("\n") + "\n", "utf8");
}

export async function appendJsonl(filePath: string, lines: string[]) {
  await fsp.appendFile(filePath, lines.join("\n") + "\n", "utf8");
}
