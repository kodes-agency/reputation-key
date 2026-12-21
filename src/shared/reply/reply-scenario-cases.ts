/**
 * One reply scenario for the whole reply (`reply-scenario-v1`). The seven
 * written cases keep the stored v2 codes, listed here in priority order: a
 * serious concern outranks a contested payment, which outranks every ordinary
 * case, even when the guest also reports another problem or adds praise.
 * Ratings without written text use star groups, optionally split by star.
 */
export const WRITTEN_SCENARIOS = [
  'serious',
  'money',
  'complaint',
  'mixed',
  'praise_with_issue',
  'praise',
  'unclear',
] as const

/** Narrow subjects an admin may treat differently inside a written case. */
export const SCENARIO_TOPICS = ['parking', 'waiting_time', 'room_cleanliness'] as const

export type WrittenScenario = (typeof WRITTEN_SCENARIOS)[number]
export type ScenarioTopic = (typeof SCENARIO_TOPICS)[number]
export type StarGroup = 'stars_1_2' | 'stars_3' | 'stars_4_5'
export type SplitStar = 'star_1' | 'star_2' | 'star_4' | 'star_5'
export type ReplyScenario = WrittenScenario | StarGroup | SplitStar

function assertStarRating(rating: number): void {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new RangeError('A star rating must be a whole number from 1 to 5.')
  }
}

export function starGroup(rating: number): StarGroup {
  assertStarRating(rating)
  if (rating <= 2) return 'stars_1_2'
  return rating === 3 ? 'stars_3' : 'stars_4_5'
}

/** The star's own setting inside a split group. Three stars is never split. */
export function splitStar(rating: number): SplitStar | null {
  assertStarRating(rating)
  switch (rating) {
    case 1:
      return 'star_1'
    case 2:
      return 'star_2'
    case 4:
      return 'star_4'
    case 5:
      return 'star_5'
    default:
      return null
  }
}
