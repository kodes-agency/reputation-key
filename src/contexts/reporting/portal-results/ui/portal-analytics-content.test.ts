import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PortalAnalyticsContent } from './portal-analytics-content'
import { RESULTS_COMPARE_OFF, RESULTS_HEALTHY } from './portal-results-stories-data'

vi.mock('#/components/features/portal/shared/use-portal-edit-access', () => ({
  usePortalEditAccess: () => ({ canEdit: false }),
}))

describe('Results for a Portal that skips ratings', () => {
  it.each([false, true])(
    'explains the switch and keeps history: %s',
    (skipPrivateRating) => {
      const html = renderToStaticMarkup(
        createElement(PortalAnalyticsContent, {
          data: RESULTS_HEALTHY,
          onSelectionChange: () => undefined,
          place: {
            propertyId: 'p',
            portalId: 'q',
            isLive: true,
            scansCounted: true,
            canOpenInbox: false,
            skipPrivateRating,
          },
        }),
      )
      expect(
        html.includes(
          'This portal is set to skip the private rating, so it collects no new ratings or notes once published.',
        ),
      ).toBe(skipPrivateRating)
      expect(html).toContain('Are they happy?')
    },
  )
})

describe('Results dates under the period control', () => {
  it.each([
    [RESULTS_COMPARE_OFF, true],
    [RESULTS_HEALTHY, false],
  ])('prints the period’s dates only while comparing is off', (data, printed) => {
    const html = renderToStaticMarkup(
      createElement(PortalAnalyticsContent, {
        data,
        onSelectionChange: () => undefined,
        place: {
          propertyId: 'p',
          portalId: 'q',
          isLive: true,
          scansCounted: true,
          canOpenInbox: false,
          skipPrivateRating: false,
        },
      }),
    )
    expect(html.includes('<p>Sep 3 – 30</p>')).toBe(printed)
  })
})
