// The Inbox's address, read from whatever a bookmark, an old notice or a typed
// URL carries. A value the page cannot read is dropped and the rest is kept:
// refusing the page left the generic error and a "Try again" that parsed the
// same address again.
import { describe, expect, it } from 'vitest'
import { inboxSearchObjectSchema, inboxSearchSchema } from './inbox-search-schema'

const ITEM_ID = '7f1c2c9e-6c7b-4a0e-9d0e-2f6a3b1c4d5e'
const PROPERTY_ID = '0b9d7c1a-3e5f-4b2a-8c6d-1e2f3a4b5c6d'

describe('inboxSearchSchema', () => {
  it('keeps the original open report selection and rejects an unbounded one', () => {
    const voice = {
      detail: 'open:other:health',
      range: '30d',
      startLocalDate: '2026-07-22',
      endLocalDate: '2026-08-20',
      revision: 'a'.repeat(64) + '~AAAAAAAAAAA',
    }
    expect(inboxSearchSchema.parse({ voice })).toEqual({ voice })
    expect(
      inboxSearchSchema.safeParse({
        voice: { ...voice, revision: 'a'.repeat(64) + '.BQ' },
      }).success,
    ).toBe(false)
    expect(
      inboxSearchSchema.safeParse({
        voice: { ...voice, revision: voice.revision + 'x'.repeat(1667) },
      }).success,
    ).toBe(false)
  })
  it('reads an address made of values it knows', () => {
    expect(
      inboxSearchSchema.parse({
        queue: 'replied',
        itemId: ITEM_ID,
        propertyId: PROPERTY_ID,
        sourceType: 'review',
        attention: 'urgent',
        aspect: 'wait_time',
        polarity: 'negative',
        since: '2026-06-13',
        until: '2026-09-10',
        q: 'breakfast',
        sort: 'oldest',
      }),
    ).toEqual({
      queue: 'replied',
      itemId: ITEM_ID,
      propertyId: PROPERTY_ID,
      sourceType: 'review',
      attention: 'urgent',
      aspect: 'wait_time',
      polarity: 'negative',
      since: '2026-06-13',
      until: '2026-09-10',
      q: 'breakfast',
      sort: 'oldest',
    })
  })

  it.each([
    ['queue', 'everything'],
    ['itemId', '123'],
    ['sourceType', 'tweet'],
    ['ratingMin', 9],
    ['ratingMax', 'five'],
    ['attention', 'critical'],
    ['aspect', 'parking_valet'],
    ['polarity', 'angry'],
    // A window is two calendar days; anything else is dropped, so a hand-edited
    // link cannot ask the list for a day that does not exist.
    ['since', 'last week'],
    ['since', '2026-13-45'],
    ['until', '20260910'],
    // The router reads `?q=123` as a number.
    ['q', 123],
    ['sort', 'recent'],
  ])('drops %s it cannot read and keeps the rest of the address', (key, value) => {
    const rest = key === 'sort' ? { q: 'late checkout' } : { sort: 'oldest' }

    expect(inboxSearchSchema.parse({ [key]: value, ...rest })).toEqual(rest)
  })

  it('reads the one combined priority choice, "Urgent and High"', () => {
    expect(inboxSearchSchema.parse({ attention: 'urgent_high' })).toEqual({
      attention: 'urgent_high',
    })
  })

  it('drops a property that is not an id, so the scope stays "All properties"', () => {
    expect(inboxSearchSchema.parse({ propertyId: 'foo', queue: 'reply' })).toEqual({
      queue: 'reply',
    })
  })

  it('still maps the folder of an old bookmark onto its queue', () => {
    expect(inboxSearchSchema.parse({ folder: 'open' })).toEqual({ queue: 'reply' })
    expect(inboxSearchSchema.parse({ folder: 'archive' })).toEqual({})
  })

  it('reads the new closed folders of the two kinds', () => {
    expect(inboxSearchSchema.parse({ queue: 'replied' })).toEqual({ queue: 'replied' })
    expect(inboxSearchSchema.parse({ queue: 'handled' })).toEqual({ queue: 'handled' })
  })

  it('reads the queue of Reviews from before the Inbox starts', () => {
    expect(inboxSearchSchema.parse({ queue: 'older' })).toEqual({ queue: 'older' })
  })

  it('reads the retired closed queue, and the closed folder, as Replied', () => {
    // A bookmark or an old notice: closed items are now split by kind (ADR 0057,
    // amended 2026-10-28), and a closed Review is by far the common one.
    expect(inboxSearchSchema.parse({ queue: 'closed' })).toEqual({ queue: 'replied' })
    expect(inboxSearchSchema.parse({ folder: 'closed' })).toEqual({ queue: 'replied' })
    expect(inboxSearchSchema.parse({ queue: 'closed', itemId: ITEM_ID })).toEqual({
      queue: 'replied',
      itemId: ITEM_ID,
    })
  })

  it('keeps the rating presets the filter can show and drops a range it cannot', () => {
    expect(inboxSearchSchema.parse({ ratingMin: '4' })).toEqual({ ratingMin: 4 })
    expect(inboxSearchSchema.parse({ ratingMin: 2, ratingMax: 4 })).toEqual({})
  })
})

describe("a property's Reviews address", () => {
  // The route omits `propertyId` (it is in the path) and parses the rest.
  const reviewsSearch = inboxSearchObjectSchema.omit({ propertyId: true })

  it('drops a value it cannot read instead of refusing the page', () => {
    expect(
      reviewsSearch.parse({ sort: 'recent', itemId: 'abc', queue: 'handled' }),
    ).toEqual({ queue: 'handled' })
  })
})
