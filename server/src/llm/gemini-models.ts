// Models retained from the recorded qualification. The first is preferred for smoke runs.
export const qualifiedGeminiModels = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'] as const;
export type QualifiedGeminiModel = typeof qualifiedGeminiModels[number];

export function isQualifiedGeminiModel(model: string): model is QualifiedGeminiModel {
  return qualifiedGeminiModels.some((qualified) => qualified === model);
}
