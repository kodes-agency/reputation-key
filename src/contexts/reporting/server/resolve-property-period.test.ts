import { describe, expect, it, vi } from 'vitest'
import type { PropertyFactsPublicApi } from '#/contexts/property/public-api'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { resolvePropertyPeriod } from './resolve-property-period'

const ORGANIZATION = organizationId('org-test')
const PROPERTY = propertyId('a0000000-0000-4000-8000-000000000001')
const NOW = new Date('2026-03-20T16:00:00.000Z')

describe('resolvePropertyPeriod', () => {
  it('counts whole days on the trusted Property calendar, across a clock change', async () => {
    const getPropertyTimezone = vi.fn(async () => 'America/New_York')
    const propertyFacts = { getPropertyTimezone } satisfies PropertyFactsPublicApi

    await expect(
      resolvePropertyPeriod(
        { propertyFacts, clock: () => NOW },
        {
          organizationId: ORGANIZATION,
          propertyId: PROPERTY,
          timeRange: '28d',
        },
      ),
    ).resolves.toEqual({
      // 20 Feb 00:00 EST to 20 Mar 00:00 EDT: today is not in the window.
      startDate: new Date('2026-02-20T05:00:00.000Z'),
      endDate: new Date('2026-03-20T04:00:00.000Z'),
      propertyTimezone: 'America/New_York',
    })
    expect(getPropertyTimezone).toHaveBeenCalledWith(ORGANIZATION, PROPERTY)
  })

  it('reads the older day counts from Property midnight to now', async () => {
    const propertyFacts = {
      getPropertyTimezone: vi.fn(async () => 'America/New_York'),
    } satisfies PropertyFactsPublicApi

    await expect(
      resolvePropertyPeriod(
        { propertyFacts, clock: () => NOW },
        {
          organizationId: ORGANIZATION,
          propertyId: PROPERTY,
          timeRange: '30d',
        },
      ),
    ).resolves.toEqual({
      // 20 Mar is day 30 of the window, so it opens on 19 Feb 00:00 EST.
      startDate: new Date('2026-02-19T05:00:00.000Z'),
      endDate: NOW,
      propertyTimezone: 'America/New_York',
    })
  })

  it('fails closed when the Property timezone cannot be resolved', async () => {
    const propertyFacts = {
      getPropertyTimezone: vi.fn(async () => null),
    } satisfies PropertyFactsPublicApi

    await expect(
      resolvePropertyPeriod(
        { propertyFacts, clock: () => NOW },
        {
          organizationId: ORGANIZATION,
          propertyId: PROPERTY,
          timeRange: '30d',
        },
      ),
    ).rejects.toMatchObject({
      _tag: 'DashboardError',
      code: 'not_found',
    })
  })
})
