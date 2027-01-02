// Per-Property setup — the setup steps derived from current facts.
//
// Pure and content-free: a Property's facts are booleans, access states and
// Google's review count, and every status reflects what is true now. Unlike the
// Organization setup checklist there is no monotonic milestone history, so a
// step that stops being true (a disconnected Google binding, an unpublished
// Portal) returns to needing attention.
//
// Seven steps always; an eighth, the Google rating goal (ADR 0067), only on an
// active Property and only where a goal can be set: Google counts ten reviews
// for it, and the viewer may set one. It is done once a goal was set (active,
// reached, or ended by a manager: a manager decided) or a manager chose "Not
// now", which counts as done the way a deferred AI decision does. A goal its
// Google location ended decided nothing about the new place, so it does not.

import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import type { PropertyId } from '#/shared/domain/ids'
import { ratingGoalOffered } from './google-numbers'

const PROPERTY_SETUP_STEP_KEYS = [
  'google_linked',
  'reviews_synced',
  'reply_language',
  'ai_decision',
  'responsible_manager',
  'reply_voice',
  'portal_published',
  'rating_goal',
] as const

export type PropertySetupStepKey = (typeof PROPERTY_SETUP_STEP_KEYS)[number]

/**
 * - `complete`: the fact holds.
 * - `pending`: the viewer can finish the step.
 * - `needs_admin`: only an AccountAdmin can finish the step.
 * - `deferred`: the AI decision or the rating goal was consciously postponed
 *   ("Not now"); it counts as decided.
 * - `waiting`: waiting for the first sync or for a suspended property to resume.
 */
export type PropertySetupStepStatus =
  | 'complete'
  | 'pending'
  | 'deferred'
  | 'needs_admin'
  | 'waiting'

/**
 * Where a step is finished: a Property settings hub section, or a Property page
 * outside the hub (its Portals, its Goals).
 */
export type PropertySetupSection =
  | 'profile'
  | 'google'
  | 'replies'
  | 'ai'
  | 'people'
  | 'targets'
  | 'portals'
  | 'goals'

type GoogleIssue = 'paused' | 'reauth_required' | 'unavailable'

export type PropertySetupStep = Readonly<{
  key: PropertySetupStepKey
  status: PropertySetupStepStatus
  /** Why a linked property cannot sync. No account identifiers leave the read. */
  googleIssue?: GoogleIssue
  /** Whether the setup questionnaire asks this step; the rest are facts or later nudges. */
  asked: boolean
  /** Where the step is finished; null when there is nothing to edit. */
  section: PropertySetupSection | null
}>

export type PropertySetupMerchantAiState = 'disabled' | 'enabled' | 'revoked' | 'paused'

/** Current, content-free facts about one live Property. */
export type PropertySetupFacts = Readonly<{
  propertyId: PropertyId
  /** `properties.google_binding_state` is `active`. */
  googleBindingActive: boolean
  /** An active, bound Property cannot use the Google account behind its link. */
  googleAccessIssue?: Exclude<GoogleIssue, 'paused'>
  /** A completed review sync exists for the Property's current source epoch. */
  reviewsSyncedForCurrentSource: boolean
  /** `properties.default_reply_language` is set. */
  replyLanguageChosen: boolean
  /** Authorization standing; `paused` is an enabled head whose notice lapsed. */
  merchantAiState: PropertySetupMerchantAiState
  /** A standing "not now" AI decision exists. */
  aiDecisionDeferred: boolean
  /** At least one current Property Responsible Manager. */
  responsibleManagerAssigned: boolean
  /** At least one Portal is published with a live publication activation. */
  portalPublished: boolean
  /** `properties.lifecycle_state` is `active`. */
  propertyActive: boolean
  /** Google's review count at the current binding; null when Google sent none. */
  googleReviewCount: number | null
  /**
   * A manager set a Google rating goal for the Property: it is active, was
   * reached, or a manager ended it. A goal ended by its Google location changing
   * or its Property being archived does not count.
   */
  ratingGoalSet: boolean
  /** A manager chose "Not now" for the Property's Google rating goal. */
  ratingGoalDeferred: boolean
}>

export type PropertySetupViewer = Readonly<{
  role: BetaInteractiveRole
  /**
   * The viewer may set a Google rating goal here (`goal.create`, with `goal.use`
   * on). Without it the rating goal step is not one of theirs to see.
   */
  ratingGoalsEnabled?: boolean
}>

export type PropertySetup = Readonly<{
  propertyId: PropertyId
  steps: readonly PropertySetupStep[]
  /** Steps with status `pending` or `needs_admin`. */
  attentionCount: number
}>

type StepDefinition = Readonly<{
  asked: boolean
  section: PropertySetupSection | null
}>

/** Decision 2: only reply language, the AI decision and the manager are asked. */
const STEP_DEFINITIONS = {
  google_linked: { asked: false, section: 'google' },
  reviews_synced: { asked: false, section: null },
  reply_language: { asked: true, section: 'replies' },
  ai_decision: { asked: true, section: 'ai' },
  responsible_manager: { asked: true, section: 'people' },
  reply_voice: { asked: true, section: 'replies' },
  portal_published: { asked: false, section: 'portals' },
  rating_goal: { asked: false, section: 'goals' },
} as const satisfies Readonly<Record<PropertySetupStepKey, StepDefinition>>

/** Decision 8: Google linking and the AI decision stay AccountAdmin work. */
function accountAdminWork(viewer: PropertySetupViewer): PropertySetupStepStatus {
  return viewer.role === 'AccountAdmin' ? 'pending' : 'needs_admin'
}

/** Done when the fact holds; otherwise `otherwise`. */
const doneOr = (
  holds: boolean,
  otherwise: PropertySetupStepStatus,
): PropertySetupStepStatus => (holds ? 'complete' : otherwise)

/** Done when it holds; put off ("Not now") when deferred; otherwise `otherwise`. */
function decided(
  holds: boolean,
  deferred: boolean,
  otherwise: PropertySetupStepStatus,
): PropertySetupStepStatus {
  if (holds) return 'complete'
  return deferred ? 'deferred' : otherwise
}

type StatusRule = (
  facts: PropertySetupFacts,
  viewer: PropertySetupViewer,
) => PropertySetupStepStatus

function googleIssueFor(facts: PropertySetupFacts): GoogleIssue | undefined {
  if (!facts.googleBindingActive) return undefined
  return facts.propertyActive ? facts.googleAccessIssue : 'paused'
}

/** Each step's status, from the facts and the viewer. */
const STATUS_OF = {
  google_linked: (facts, viewer) => {
    const issue = googleIssueFor(facts)
    if (issue === 'paused') return 'waiting'
    return doneOr(facts.googleBindingActive && !issue, accountAdminWork(viewer))
  },
  reviews_synced: (facts) =>
    doneOr(
      facts.reviewsSyncedForCurrentSource,
      facts.googleBindingActive && !googleIssueFor(facts) ? 'waiting' : 'pending',
    ),
  reply_language: (facts) => doneOr(facts.replyLanguageChosen, 'pending'),
  ai_decision: (facts, viewer) =>
    facts.merchantAiState === 'paused'
      ? accountAdminWork(viewer)
      : decided(
          facts.merchantAiState === 'enabled',
          facts.aiDecisionDeferred,
          accountAdminWork(viewer),
        ),
  responsible_manager: (facts) => doneOr(facts.responsibleManagerAssigned, 'pending'),
  // A property always has a reply voice: its own or the account's, and the
  // account's starts with working defaults.
  reply_voice: () => 'complete',
  portal_published: (facts) => doneOr(facts.portalPublished, 'pending'),
  rating_goal: (facts) =>
    decided(facts.ratingGoalSet, facts.ratingGoalDeferred, 'pending'),
} as const satisfies Readonly<Record<PropertySetupStepKey, StatusRule>>

/**
 * Whether a step is the viewer's to see. The rating goal step is, on an active
 * Property, where a goal can be set or one was set already (it stays counted
 * when Google's count is not read any more). A suspended Property keeps its
 * goal, but not the step.
 */
function stepShown(
  key: PropertySetupStepKey,
  facts: PropertySetupFacts,
  viewer: PropertySetupViewer,
): boolean {
  if (key !== 'rating_goal') return true
  if (viewer.ratingGoalsEnabled !== true || !facts.propertyActive) return false
  return facts.ratingGoalSet || ratingGoalOffered(facts)
}

/** The steps the viewer sees, in setup order: seven, or eight with the rating goal. */
export function derivePropertySetupSteps(
  facts: PropertySetupFacts,
  viewer: PropertySetupViewer,
): readonly PropertySetupStep[] {
  const shown = PROPERTY_SETUP_STEP_KEYS.filter((key) => stepShown(key, facts, viewer))
  const googleIssue = googleIssueFor(facts)
  return shown.map((key) =>
    Object.freeze({
      key,
      status: STATUS_OF[key](facts, viewer),
      ...(key === 'google_linked' && googleIssue ? { googleIssue } : {}),
      asked: STEP_DEFINITIONS[key].asked,
      section: STEP_DEFINITIONS[key].section,
    }),
  )
}

/** Steps someone still has to act on; `deferred`, `waiting` and `complete` do not count. */
export function propertySetupAttentionCount(steps: readonly PropertySetupStep[]): number {
  return steps.filter(
    (step) => step.status === 'pending' || step.status === 'needs_admin',
  ).length
}

/** Steps that are done for the viewer: a deferred step ("Not now") counts as decided. */
export function propertySetupCompletedCount(steps: readonly PropertySetupStep[]): number {
  return steps.filter((step) => step.status === 'complete' || step.status === 'deferred')
    .length
}

/**
 * The one step to point a viewer at: their own work where there is somewhere to
 * finish it; else work waiting on an AccountAdmin; else whatever is left — a
 * first sync that cannot start or is running. `null` once nothing is left.
 *
 * A pending step without a section is only ever the first sync while Google is
 * unlinked, which nobody can do directly: linking Google comes first, and for a
 * PropertyManager that link is AccountAdmin work.
 */
export function nextPropertySetupStep(
  steps: readonly PropertySetupStep[],
): PropertySetupStep | null {
  return (
    steps.find((step) => step.status === 'pending' && step.section !== null) ??
    steps.find((step) => step.status === 'needs_admin') ??
    steps.find((step) => step.status === 'pending' || step.status === 'waiting') ??
    null
  )
}

/**
 * The steps a Property needs to answer its reviews: they arrive, a reply has a
 * language, and someone hears of each one. The others make it better.
 */
const REQUIRED_STEP_KEYS: ReadonlySet<PropertySetupStepKey> = new Set([
  'google_linked',
  'reviews_synced',
  'reply_language',
  'responsible_manager',
])

/** The required step to point a viewer at; `null` once only optional steps are left. */
export function nextRequiredPropertySetupStep(
  steps: readonly PropertySetupStep[],
): PropertySetupStep | null {
  return nextPropertySetupStep(steps.filter((step) => REQUIRED_STEP_KEYS.has(step.key)))
}

export function derivePropertySetup(
  facts: PropertySetupFacts,
  viewer: PropertySetupViewer,
): PropertySetup {
  const steps = derivePropertySetupSteps(facts, viewer)
  return Object.freeze({
    propertyId: facts.propertyId,
    steps,
    attentionCount: propertySetupAttentionCount(steps),
  })
}
