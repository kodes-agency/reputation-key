// Properties and figures for the stories of the Properties list that are about its
// layout or its controls: each story changes the one thing it shows.
import type { PropertyComparison } from '#/contexts/property/lifecycle/ui/list/property-list-page'
import type { PropertyListProperty } from '#/contexts/property/lifecycle/ui/list/property-list-view'

/** A working Property linked to Google. Its name is its id. */
export const linkedProperty = (name: string): PropertyListProperty => ({
  id: name,
  name,
  address: null,
  countryCode: 'US',
  googleBindingState: 'active',
  lifecycleState: 'active',
})

/** A rating from Google today, no Google goal, and so many open items. */
export const propertyFigures = (openItems: number): PropertyComparison => ({
  timezone: 'Europe/Sofia',
  google: {
    shows: 4.2,
    reviewCount: 40,
    asOf: '2026-10-12T08:00:00.000Z',
    current: true,
  },
  ratingGoal: { kind: 'none', offered: false },
  attention: {
    total: openItems,
    overdue: 0,
    oldestOverdueItemId: null,
    itemsToTriage: openItems,
    escalated: 0,
    goalsBehindPace: 0,
  },
})
