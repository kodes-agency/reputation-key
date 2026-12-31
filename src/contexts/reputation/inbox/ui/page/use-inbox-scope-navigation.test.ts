import { describe, expect, it } from 'vitest'
import {
  isInboxScopeInView,
  searchAfterInboxScopeChange,
} from './use-inbox-scope-navigation'

describe('searchAfterInboxScopeChange', () => {
  it('keeps queue, filters and sort but drops the opened item and the old scope', () => {
    expect(
      searchAfterInboxScopeChange({
        queue: 'closed',
        ratingMax: 2,
        sort: 'oldest',
        itemId: '20000000-0000-4000-8000-000000000001',
        propertyId: '10000000-0000-4000-8000-000000000001',
      }),
    ).toEqual({ queue: 'closed', ratingMax: 2, sort: 'oldest' })
  })

  it('carries nothing from a search that is not an object', () => {
    expect(searchAfterInboxScopeChange(null)).toEqual({})
    expect(searchAfterInboxScopeChange('queue=closed')).toEqual({})
  })
})

describe('isInboxScopeInView', () => {
  const PROPERTY = '10000000-0000-4000-8000-000000000001'
  const OTHER = '10000000-0000-4000-8000-000000000002'

  it('reads All properties from the organization-wide inbox', () => {
    const inbox = { pathname: '/inbox', search: { queue: 'reply' } }
    expect(isInboxScopeInView(inbox, null)).toBe(true)
    expect(isInboxScopeInView(inbox, PROPERTY)).toBe(false)
  })

  it('reads a property from its own Reviews page, whatever item is open', () => {
    const reviews = {
      pathname: `/properties/${PROPERTY}/reviews`,
      search: { itemId: '20000000-0000-4000-8000-000000000001' },
    }
    expect(isInboxScopeInView(reviews, PROPERTY)).toBe(true)
    expect(isInboxScopeInView(reviews, OTHER)).toBe(false)
    expect(isInboxScopeInView(reviews, null)).toBe(false)
  })

  it('leaves a finding and its open review behind when switching properties or selecting All properties', () => {
    const search = {
      propertyId: PROPERTY,
      itemId: '20000000-0000-4000-8000-000000000001',
      voice: {
        detail: 'topic:location_access',
        range: '30d',
        startLocalDate: '2026-03-01',
        endLocalDate: '2026-03-30',
        revision: 'a'.repeat(64),
      },
    }
    const inbox = { pathname: '/inbox', search }
    expect(isInboxScopeInView(inbox, PROPERTY)).toBe(true)
    expect(isInboxScopeInView(inbox, OTHER)).toBe(false)
    expect(isInboxScopeInView(inbox, null)).toBe(false)
    expect(searchAfterInboxScopeChange(search)).toEqual({})
  })

  it('reads a property from an inbox deep link', () => {
    const deepLink = { pathname: '/inbox', search: { propertyId: PROPERTY } }
    expect(isInboxScopeInView(deepLink, PROPERTY)).toBe(true)
    expect(isInboxScopeInView(deepLink, null)).toBe(false)
  })
})
