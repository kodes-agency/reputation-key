// The parts the Guest voice fixtures are built from: stable ids and permitted examples
// the way the server hands them over (item id, day and stars, never words). The figures
// are the production builders'; a test holds each fixture to the read model's own rules.
import type { GuestVoiceExample } from '../contracts'

export const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'

/**
 * A stable id in a fixture: `a000…0007`. `a` names an issue group and `b` a review;
 * `c` names an Inbox item, so an example's link can never be mistaken for a review id.
 */
export function fixtureId(prefix: 'a' | 'b' | 'c', number: number): string {
  return `${prefix}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
}

/** A permitted direct Inbox link as the detail returns it: the item, its day and its stars. */
export function exampleOf(
  example: Readonly<{
    itemNumber: number
    localDate: string
    rating: GuestVoiceExample['rating']
  }>,
): GuestVoiceExample {
  return {
    inboxItemId: fixtureId('c', example.itemNumber),
    localDate: example.localDate,
    rating: example.rating,
  }
}
