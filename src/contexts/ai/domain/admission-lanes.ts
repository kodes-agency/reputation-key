// AI admission lanes — the one budget table for provider-bound AI work.
//
// Every provider call is admitted exactly once, before its execution attempt is
// claimed, against three scopes (global, organization, property) in one of two
// lanes. Interactive work (a manager waiting on a reply draft, or an analysis
// requested for the review on screen) and background work (review analysis
// backlogs) have independent buckets in every scope, so a property's backlog can
// never consume the capacity a manager's draft needs. ADR 0058 records these
// numbers; change them here and in the ADR together.

export const AI_ADMISSION_LANES = ['interactive', 'background'] as const
export type AiAdmissionLane = (typeof AI_ADMISSION_LANES)[number]

export const AI_ADMISSION_SCOPES = ['global', 'organization', 'property'] as const
export type AiAdmissionScope = (typeof AI_ADMISSION_SCOPES)[number]

type LaneBudget = Readonly<Record<AiAdmissionLane, number>>
type ScopeBudget = Readonly<Record<AiAdmissionScope, LaneBudget>>

/** Sliding window over which admissions per scope and lane are counted. */
export const AI_ADMISSION_RATE_WINDOW_MILLIS = 60_000

/** Background drafts share analysis capacity, so their own sliding-minute caps are lower. */
export const AI_BACKGROUND_DRAFT_RATE_PER_MINUTE = Object.freeze({
  actor: 6,
  organization: 30,
})

/**
 * How long an admission holds its in-flight slot when its owner never releases
 * it. It outlives the provider request deadline of every admitted profile
 * (70 s for analysis and reply drafting) plus the result writes that follow, so
 * a slow call is not counted as free capacity while it is still running.
 */
export const AI_ADMISSION_LEASE_MILLIS = 90_000

/**
 * The provider account's per-minute limits for the pinned model (`gpt-6-luna`).
 * The account moved to the Launch tier on 2026-12-04; these are the figures on
 * the owner's OpenAI limits page that day (they were 5,000 requests and
 * 2,000,000 tokens before). The provider counts a request's output ceiling
 * against the token limit before it answers.
 */
export const AI_PROVIDER_ACCOUNT_LIMITS_PER_MINUTE = Object.freeze({
  requests: 10_000,
  tokens: 10_000_000,
})

/**
 * Review analyses per minute the background lane may admit across the whole
 * account. This is the one number a rate step changes: the rates and the
 * in-flight caps below are derived from it. The first deployed step is 350; the
 * target is 700, which the provider limits above already carry (a v3 analysis
 * counts about 7,900 tokens, so 700 a minute is about 5.5 million of the 10
 * million, and both lanes together stay under 60% of the token limit and 50% of
 * the request limit). Raising it is a deploy, never a runtime setting; the
 * emergency stop stays `pnpm ops ai-control`.
 */
export const AI_BACKGROUND_ANALYSES_PER_MINUTE = 350

/**
 * Share of the global background budget one organization may use. It stays a
 * little below the global figure so that one organization's history can never
 * take every slot: another organization's reviews analysed on delivery always
 * find room.
 */
const ORGANIZATION_BACKGROUND_SHARE = 0.9

/**
 * Background slots needed to carry a rate. An analysis takes about 5.5 s end to
 * end on the beta, so one slot does about 11 a minute; a tenth of the rate in
 * slots leaves about 10% headroom, which keeps the rate, not the slot count, the
 * binding limit.
 */
function backgroundSlotsFor(analysesPerMinute: number): number {
  return Math.ceil(analysesPerMinute / 10)
}

function organizationShare(globalBackground: number): number {
  return Math.floor(globalBackground * ORGANIZATION_BACKGROUND_SHARE)
}

/**
 * Admissions per sliding minute. The background lane is derived from
 * `AI_BACKGROUND_ANALYSES_PER_MINUTE`: the global figure is that rate, and an
 * organization or one property may use 90% of it, so a single import can run
 * almost as fast as the account allows while leaving the rest to other
 * organizations. Property limits equal the organization's until the load test
 * says otherwise. The interactive lane is sized against a manager: a draft
 * takes about ten seconds, so Draft, Shorter, Tone and Try again straight through
 * ask for six a minute, and that must never read as other requests being busy.
 */
export const AI_ADMISSION_RATE_PER_MINUTE: ScopeBudget = Object.freeze({
  global: Object.freeze({
    interactive: 24,
    background: AI_BACKGROUND_ANALYSES_PER_MINUTE,
  }),
  organization: Object.freeze({
    interactive: 12,
    background: organizationShare(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
  property: Object.freeze({
    interactive: 6,
    background: organizationShare(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
})

/**
 * Concurrent provider calls. For history these, with the end-to-end time of an
 * analysis (p50 4.8 s, p90 9.3 s on the beta, 2026-10-30), set the pace as much
 * as the rates do, so the background caps are sized from the rate (see
 * `backgroundSlotsFor`); the organization and property caps are 90% of the
 * global one, as for the rates. The drain keeps the global cap in flight
 * (`AI_BACKLOG_DRAIN_CONCURRENCY`); the organization cap below it leaves slots
 * one organization's history can never take, for other organizations and for
 * reviews analysed on delivery. The interactive caps are unchanged.
 */
export const AI_ADMISSION_IN_FLIGHT: ScopeBudget = Object.freeze({
  global: Object.freeze({
    interactive: 8,
    background: backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE),
  }),
  organization: Object.freeze({
    interactive: 4,
    background: organizationShare(backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE)),
  }),
  property: Object.freeze({
    interactive: 2,
    background: organizationShare(backgroundSlotsFor(AI_BACKGROUND_ANALYSES_PER_MINUTE)),
  }),
})

/**
 * Slots an on-demand analysis must leave free in the interactive lane, so the
 * reviews a manager clicks through can never exhaust the lane their reply
 * drafts use.
 */
export const AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM = 1

export function isAiAdmissionLane(value: unknown): value is AiAdmissionLane {
  return (AI_ADMISSION_LANES as readonly unknown[]).includes(value)
}

export function isAiAdmissionScope(value: unknown): value is AiAdmissionScope {
  return (AI_ADMISSION_SCOPES as readonly unknown[]).includes(value)
}
