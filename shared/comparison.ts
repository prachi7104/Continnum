// Validated contracts for historical claims, observations and comparison results.
import { z } from 'zod';

export const verdictSchema = z.enum(['changed', 'unchanged', 'incomparable', 'conflicting', 'new', 'unverified']);
export type Verdict = z.infer<typeof verdictSchema>;

// Model output, as frozen in ARCHITECTURE §8.1. Everything in it is a proposal that code checks.
export const sideSchema = z.object({
  value: z.string().min(1).max(300),
  numericClaim: z.number().nullable(),
  currency: z.string().nullable(), unit: z.string().nullable(),
  period: z.enum(['month', 'year', 'one_time', 'usage', 'none']).nullable(),
  variant: z.string().nullable(), region: z.string().nullable(),
  conditions: z.array(z.string()).max(4),
  cites: z.array(z.string()).min(1),
});
export type Side = z.infer<typeof sideSchema>;
export const comparisonItemSchema = z.object({
  entity: z.string().min(1), attribute: z.string().min(1),
  baselineRefs: z.array(z.string()).min(1),
  then: sideSchema.nullable(), nowObservations: z.array(sideSchema).max(4),
  modelVerdict: verdictSchema,
  note: z.string().max(240),
});
export type ComparisonItem = z.infer<typeof comparisonItemSchema>;

export const valueSchema = z.object({
  kind: z.enum(['money', 'percent', 'quantity', 'number', 'version', 'date', 'boolean', 'text']),
  // Exact source wording, so every normalized value can be traced back.
  raw: z.string(),
  number: z.number().nullable(), max: z.number().nullable(),
  text: z.string().nullable(),
  // ISO code, or a bare symbol such as "$" when the source does not say which currency it means.
  currency: z.string().nullable(), unit: z.string().nullable(),
  bound: z.enum(['min', 'max', 'approximate']).nullable(),
});
export type Value = z.infer<typeof valueSchema>;

export const observationSchema = z.object({
  entity: z.string(), attribute: z.string(),
  value: valueSchema,
  unit: z.string().nullable(), period: z.string().nullable(), variant: z.string().nullable(), region: z.string().nullable(),
  // Offers change what a price means: annual billing, introductory, legacy and similar.
  offers: z.array(z.string()), conditions: z.array(z.string()),
  applicable: z.object({ scope: z.literal('current'), from: z.string().nullable() }),
  refs: z.array(z.string()).min(1),
  sourceText: z.string(),
  retrievedAt: z.string().nullable(), publishedAt: z.string().nullable(),
  provenance: z.enum(['earlier_answer', 'source', 'sample']),
  unknown: z.array(z.string()),
});
export type Observation = z.infer<typeof observationSchema>;

export const claimSchema = z.object({
  id: z.string(), messageId: z.string(), conversationId: z.string(),
  text: z.string(),
  // What the earlier sentence is: only said, said with a source, or directly comparable to a new observation.
  standing: z.enum(['statement', 'evidence_backed', 'comparable_observation', 'incomplete']),
  origin: z.enum(['real', 'sample']),
  statedAtLogical: z.string(), recordedAt: z.string(),
  evidenceRefs: z.array(z.string()), evidenceRetrievedAt: z.array(z.string()),
  values: z.array(z.object({ entity: z.string().nullable(), value: valueSchema })),
});
export type Claim = z.infer<typeof claimSchema>;

export const comparisonRowSchema = z.object({
  entity: z.string(), attribute: z.string().nullable(), claimId: z.string().nullable(),
  verdict: verdictSchema, basis: z.enum(['claim_only', 'evidence']).nullable(),
  then: observationSchema.nullable(), now: z.array(observationSchema),
  reasons: z.array(z.string()),
  // Real time between the two retrievals. Never derived from a conversation's logical date.
  intervalMinutes: z.number().nullable(), changeDate: z.string().nullable(),
  statement: z.string(), modelVerdict: verdictSchema.nullable(),
});
export type ComparisonRow = z.infer<typeof comparisonRowSchema>;

export const coverageSchema = z.object({
  requested: z.number(), validated: z.number(), comparable: z.number(), conflicting: z.number(),
  unsupported: z.number(), missing: z.number(),
});
export const comparisonReportSchema = z.object({
  rows: z.array(comparisonRowSchema), coverage: coverageSchema, headline: z.string(),
  // Items the model added that nobody asked for. They never count towards coverage.
  unrequested: z.array(comparisonRowSchema),
  excluded: z.array(z.object({ messageId: z.string(), reason: z.string() })),
  invalidItems: z.number(), verdictDisagreements: z.number(),
});
export type ComparisonReport = z.infer<typeof comparisonReportSchema>;

export const comparisonFailureSchema = z.enum(['search_failed', 'not_configured', 'model_unavailable', 'time_limit', 'output_invalid', 'output_truncated', 'sample_not_searched']);
export type ComparisonFailure = z.infer<typeof comparisonFailureSchema>;
/** What one turn stores and shows. Reloading needs nothing else. */
export const comparisonViewSchema = comparisonReportSchema.extend({
  version: z.literal(1),
  // 'sample' means that both sides are authored demonstration data and nothing was searched.
  source: z.enum(['live', 'sample']),
  failure: comparisonFailureSchema.nullable(),
  baselines: z.array(z.object({
    messageId: z.string(), conversationId: z.string(), title: z.string(), question: z.string(), origin: z.enum(['real', 'sample']),
    logicalAt: z.string(), recordedAt: z.string(),
    // Sources that the earlier answer cited, under that answer's own E numbers.
    sources: z.array(z.object({ ref: z.string(), title: z.string(), url: z.string(), domain: z.string(), retrievedAt: z.string() })),
  })),
  claims: z.array(claimSchema),
  sampleSources: z.array(z.object({ ref: z.string(), title: z.string(), sentences: z.array(z.string()) })),
});
export type ComparisonView = z.infer<typeof comparisonViewSchema>;
export const labDemoQuestion = 'Has anything changed since our photo storage comparison, and is there anything new on Palewind?';
