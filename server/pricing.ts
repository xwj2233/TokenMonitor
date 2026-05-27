import type { SessionRecord, TokenUsage } from "./types.js";

export type ModelPricing = {
  label: string;
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  outputUsdPerMillion: number;
  fallback?: boolean;
};

export type CostSummary = {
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

const ZERO_COST: CostSummary = {
  totalUsd: 0,
  inputUsd: 0,
  cachedInputUsd: 0,
  outputUsd: 0,
  pricedSessionCount: 0,
  fallbackSessionCount: 0,
  unknownSessionCount: 0,
  currency: "USD",
  label: "OpenAI API 标准价估算"
};

export function pricingForModel(model: string): ModelPricing | null {
  const normalized = model.toLowerCase();
  if (normalized.includes("gpt-5.5")) {
    return { label: "GPT-5.5", inputUsdPerMillion: 5, cachedInputUsdPerMillion: 0.5, outputUsdPerMillion: 30 };
  }
  if (normalized.includes("gpt-5.4-mini")) {
    return { label: "GPT-5.4 mini", inputUsdPerMillion: 0.75, cachedInputUsdPerMillion: 0.075, outputUsdPerMillion: 4.5 };
  }
  if (normalized.includes("gpt-5.4")) {
    return { label: "GPT-5.4", inputUsdPerMillion: 2.5, cachedInputUsdPerMillion: 0.25, outputUsdPerMillion: 15 };
  }
  if (normalized.includes("gpt-5.3")) {
    return {
      label: "按 GPT-5.4 估算",
      inputUsdPerMillion: 2.5,
      cachedInputUsdPerMillion: 0.25,
      outputUsdPerMillion: 15,
      fallback: true
    };
  }
  if (normalized.includes("gpt-5.2")) {
    return { label: "GPT-5.2", inputUsdPerMillion: 1.75, cachedInputUsdPerMillion: 0.175, outputUsdPerMillion: 14 };
  }
  if (normalized.includes("gpt-5.1") || normalized.includes("gpt-5")) {
    return { label: "GPT-5/5.1", inputUsdPerMillion: 1.25, cachedInputUsdPerMillion: 0.125, outputUsdPerMillion: 10 };
  }
  if (normalized.includes("codex-auto-review")) {
    return {
      label: "按 GPT-5.1-Codex 估算",
      inputUsdPerMillion: 1.25,
      cachedInputUsdPerMillion: 0.125,
      outputUsdPerMillion: 10,
      fallback: true
    };
  }
  return null;
}

export function costForUsage(usage: TokenUsage, pricing: ModelPricing) {
  const uncachedInputTokens = Math.max(usage.inputTokens - usage.cachedInputTokens, 0);
  const inputUsd = (uncachedInputTokens / 1_000_000) * pricing.inputUsdPerMillion;
  const cachedInputUsd = (usage.cachedInputTokens / 1_000_000) * pricing.cachedInputUsdPerMillion;
  const outputUsd = (usage.outputTokens / 1_000_000) * pricing.outputUsdPerMillion;
  return {
    inputUsd,
    cachedInputUsd,
    outputUsd,
    totalUsd: inputUsd + cachedInputUsd + outputUsd
  };
}

export function summarizeCost(sessions: SessionRecord[]): CostSummary {
  return sessions.reduce<CostSummary>(
    (summary, session) => {
      const pricing = pricingForModel(session.model);
      if (!pricing) {
        summary.unknownSessionCount += 1;
        return summary;
      }
      const cost = costForUsage(session.usage, pricing);
      summary.totalUsd += cost.totalUsd;
      summary.inputUsd += cost.inputUsd;
      summary.cachedInputUsd += cost.cachedInputUsd;
      summary.outputUsd += cost.outputUsd;
      summary.pricedSessionCount += 1;
      if (pricing.fallback) {
        summary.fallbackSessionCount += 1;
      }
      return summary;
    },
    { ...ZERO_COST }
  );
}
