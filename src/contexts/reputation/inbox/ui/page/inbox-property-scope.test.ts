import { describe, expect, it } from 'vitest'
import {
  isOnePropertyInbox,
  offersPropertyScope,
  scopeCount,
  showsPropertyNames,
  sortScopeProperties,
  type InboxPropertyScopeInput,
  type InboxScopeProperty,
} from './inbox-property-scope'

const property = (id: string, name = id): InboxScopeProperty => ({ id, name })

describe('sortScopeProperties', () => {
  it('orders by name the way a person reads it, never by count', () => {
    const sorted = sortScopeProperties([
      property('3', 'rila Grand Hotel'),
      property('1', 'Hotel 10'),
      property('2', 'Hotel 9'),
      property('4', 'Black Sea Residence'),
    ])

    expect(sorted.map((p) => p.name)).toEqual([
      'Black Sea Residence',
      'Hotel 9',
      'Hotel 10',
      'rila Grand Hotel',
    ])
  })

  it('leaves the route data it was given untouched', () => {
    const properties = [property('b', 'B'), property('a', 'A')]
    sortScopeProperties(properties)
    expect(properties.map((p) => p.id)).toEqual(['b', 'a'])
  })
})

describe('offersPropertyScope', () => {
  it('offers a choice only when there is more than one property', () => {
    expect(offersPropertyScope([])).toBe(false)
    expect(offersPropertyScope([property('a')])).toBe(false)
    expect(offersPropertyScope([property('a'), property('b')])).toBe(true)
  })
})

describe('a property name beside a review', () => {
  const [a, b] = [property('a'), property('b')]
  const scope = (
    properties: ReadonlyArray<InboxScopeProperty>,
    removed?: ReadonlyArray<InboxScopeProperty>,
  ): InboxPropertyScopeInput => ({
    properties,
    removed,
    activePropertyId: null,
    includeAll: true,
    onSelect: () => undefined,
  })

  it('is left out when the only property has no removed one beside it', () => {
    expect(isOnePropertyInbox([a], [])).toBe(true)
    expect(showsPropertyNames(scope([a]), undefined)).toBe(false)
    expect(showsPropertyNames(scope([a], []), undefined)).toBe(false)
  })

  it('is shown when a removed property still has reviews in the list', () => {
    expect(isOnePropertyInbox([a], [b])).toBe(false)
    expect(showsPropertyNames(scope([a], [b]), undefined)).toBe(true)
  })

  it('is shown for several properties until one is chosen', () => {
    expect(showsPropertyNames(scope([a, b]), undefined)).toBe(true)
    expect(showsPropertyNames(scope([a, b]), 'a')).toBe(false)
    expect(showsPropertyNames(scope([a], [b]), 'b')).toBe(false)
  })

  it('is shown while the properties are not known', () => {
    expect(showsPropertyNames(undefined, undefined)).toBe(true)
    expect(showsPropertyNames(scope([]), undefined)).toBe(true)
  })
})

describe('scopeCount', () => {
  const counts = {
    queue: 'reply' as const,
    total: 23,
    byProperty: { elegance: 12, rila: 8, blackSea: 3 },
    replyStages: true,
  }

  it('reads the organization total for All properties', () => {
    expect(scopeCount(counts, null)).toBe(23)
  })

  it('reads zero for a property with nothing in the queue', () => {
    expect(scopeCount(counts, 'rila')).toBe(8)
    expect(scopeCount(counts, 'borovets')).toBe(0)
  })

  it('has no count before the counts load', () => {
    expect(scopeCount(undefined, null)).toBeUndefined()
    expect(scopeCount(undefined, 'rila')).toBeUndefined()
  })
})
