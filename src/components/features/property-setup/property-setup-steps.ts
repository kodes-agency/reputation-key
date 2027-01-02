import type {
  PropertySetup,
  PropertySetupSection,
  PropertySetupStep,
  PropertySetupStepKey,
} from '#/contexts/reporting/public-api'
import { RATING_GOAL_ARRIVAL_SEARCH } from '#/contexts/reporting/rating-goals/ui/rating-goal-arrival-search'

const STEP_LABEL: Readonly<Record<PropertySetupStepKey, string>> = {
  google_linked: 'Link the Google Business Profile',
  reviews_synced: 'Sync Google reviews',
  reply_language: 'Choose a reply language',
  ai_decision: 'Decide on AI',
  responsible_manager: 'Choose who gets review alerts',
  reply_voice: 'Set the reply voice',
  portal_published: 'Publish a portal',
  rating_goal: 'Set a Google rating goal',
}

export function propertySetupStepLabel(step: PropertySetupStep): string {
  if (step.googleIssue === 'paused') return 'Google sync is paused'
  if (step.googleIssue === 'reauth_required') return 'Reconnect the Google account'
  if (step.googleIssue === 'unavailable') return 'Check the Google account'
  if (step.key === 'reviews_synced' && step.status === 'waiting') {
    return 'Reviews are syncing'
  }
  if (step.key === 'ai_decision' && step.status === 'needs_admin') {
    return 'An account admin decides on AI'
  }
  return STEP_LABEL[step.key]
}

/**
 * Whether AI is on for the property, read from the setup step that tracks it, so
 * a role that cannot read the AI authorization itself (a PropertyManager) still
 * sees the state. A deferred, revoked or undecided step is off. `undefined`
 * until setup is available.
 */
export function propertyAiIsOn(setup: PropertySetup | undefined): boolean | undefined {
  const step = setup?.steps.find((candidate) => candidate.key === 'ai_decision')
  return step === undefined ? undefined : step.status === 'complete'
}

/** Steps the viewer should see as open work, in setup order. */
export function openPropertySetupSteps(
  setup: PropertySetup,
): ReadonlyArray<PropertySetupStep> {
  return setup.steps.filter(
    (step) =>
      step.status === 'pending' ||
      step.status === 'needs_admin' ||
      step.status === 'waiting',
  )
}

/** The first open step that is finished on this settings page; null when none is. */
export function openPropertySetupStepIn(
  setup: PropertySetup,
  section: string | null,
): PropertySetupStep | null {
  // The first review sync has no section, and no page finishes it.
  if (section === null) return null
  return openPropertySetupSteps(setup).find((step) => step.section === section) ?? null
}

export function completedPropertySetupStepCount(setup: PropertySetup): number {
  return setup.steps.filter(
    (step) => step.status === 'complete' || step.status === 'deferred',
  ).length
}

/** Team, Portals and Goals each have their own page outside Property settings. */
type PageSection = Extract<PropertySetupSection, 'people' | 'portals' | 'goals'>
type SettingsSection = Exclude<PropertySetupSection, PageSection>

function isPageSection(section: PropertySetupSection) {
  return section === 'people' || section === 'portals' || section === 'goals'
}

/** Open the first actionable settings section, falling back to Profile. */
export function firstPropertySetupSection(setup: PropertySetup): SettingsSection | null {
  for (const { status, section } of setup.steps) {
    if (status === 'pending' && section !== null && !isPageSection(section)) {
      return section
    }
  }
  return null
}

export type PropertySetupStepTarget =
  | `/properties/$propertyId/${PageSection}`
  | `/properties/$propertyId/settings/${SettingsSection}`

/**
 * The page that finishes a step: its settings section, or the Team, Portals or Goals
 * page, which live outside the hub (the Goals page opens the rating goal wizard
 * on arrival, `propertySetupStepSearch`). `null` for a step with nothing to
 * edit (the first review sync).
 */
export function propertySetupStepTarget(
  step: PropertySetupStep,
): PropertySetupStepTarget | null {
  if (step.section === null) return null
  if (isPageSection(step.section)) return `/properties/$propertyId/${step.section}`
  return `/properties/$propertyId/settings/${step.section}`
}

/**
 * What a step's link carries: the rating goal step opens its wizard on arrival
 * at the Goals page, one click as the Overview's prompt is. No other step does.
 */
export function propertySetupStepSearch(
  step: PropertySetupStep,
): typeof RATING_GOAL_ARRIVAL_SEARCH | undefined {
  return step.key === 'rating_goal' ? RATING_GOAL_ARRIVAL_SEARCH : undefined
}

/**
 * Whether a manager chose "Not now" for the Google rating goal: the Overview's
 * prompt then says nothing. `undefined` until setup is available; false where
 * the step is open, done, or not the viewer's.
 */
export function ratingGoalNotNowChosen(
  setup: PropertySetup | undefined,
): boolean | undefined {
  if (setup === undefined) return undefined
  return setup.steps.some(
    (step) => step.key === 'rating_goal' && step.status === 'deferred',
  )
}
