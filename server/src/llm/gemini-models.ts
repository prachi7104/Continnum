// Models retained from the recorded qualification. The first is preferred for smoke runs.
export const qualifiedGeminiModels = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;
export type QualifiedGeminiModel = typeof qualifiedGeminiModels[number];

// Fastest first output recorded from November to December 2026. See docs/PHASE-5A-RESEARCH-READINESS.md.
export const fastestFirstOutputMs: Record<QualifiedGeminiModel, number> = { 'gemini-3.5-flash-lite': 1041, 'gemini-3.6-flash': 16160 };

export function isQualifiedGeminiModel(model: string): model is QualifiedGeminiModel {
  return qualifiedGeminiModels.some((qualified) => qualified === model);
}
