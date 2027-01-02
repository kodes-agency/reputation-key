// The Overview page with everything in place. Its stories take these props and
// change the one they are about. It draws several areas, so no area holds it.
import { googlePerformanceReportFixture } from '#/contexts/integration/performance/ui/google-performance-report-fixtures'
import type { getPropertyGooglePerformance } from '#/contexts/integration/server/google-performance'
import type { GoogleNumbersView } from '#/contexts/reporting/public-api'
import { PROPERTY_ID } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import { HAMPTON_READ } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import type { OverviewGuestVoiceServerFns } from '#/contexts/ai/guest-voice/ui/overview-guest-voice'
import {
  activeSignals,
  populatedDashboard,
  property as dashboardProperty,
  waitingReviews,
} from '#/contexts/reporting/property-overview/ui/property-dashboard-stories-data'

/**
 * The dashboard property under a real UUID, as every property has: Customer voice keys and
 * checks its reads by that id (and the fixtures' Inbox links name it), so an id of
 * another shape is never trusted and the row would stay on its loading line.
 */
export const property = { ...dashboardProperty, id: PROPERTY_ID }

// A lease that renews: `{ ok: false }` makes the hook clear the report as an
// authorization loss, which is correct behaviour and the wrong fixture here.
const renewLease = (async (input: { data: { leaseRef: string } }) => ({
  ok: true as const,
  lease: {
    leaseRef: input.data.leaseRef,
    expiresAt: '2030-08-12T12:20:30.000Z',
    ttlSeconds: 30,
    renewAfterMs: 10_000 as const,
  },
})) as never

export const googleUnavailable = {
  getPerformance: (async () => ({
    status: 'unavailable',
    reason: 'disconnected',
    action: 'open_integrations',
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

const googleReport = googlePerformanceReportFixture()
export const googleViews = googleReport.metrics.find((entry) => entry.key === 'views')
  ?.current.total

const googleReady = {
  getPerformance: (async () => ({
    status: 'ready',
    // The fixture's 15 minutes are the real calendar's; a story outlives them.
    data: { ...googleReport, contentExpiresAt: '2030-08-12T12:35:00.000Z' },
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

export const answering = (page: unknown): OverviewGuestVoiceServerFns => ({
  getGuestVoice: async () => page,
})

/** Google's own number and count, read an hour before the stories' clock. */
export const GOOGLE: GoogleNumbersView = {
  shows: 4.3,
  reviewCount: 412,
  asOf: '2026-10-14T11:00:00.000Z',
  current: true,
}

export const overviewArgs = {
  property,
  propertyId: property.id,
  lifetime: populatedDashboard,
  pulse: populatedDashboard,
  google: GOOGLE,
  signals: activeSignals,
  awaitingReply: waitingReviews,
  guestVoiceFns: answering({ ...HAMPTON_READ, dailyConcern: null }),
  profileViewsFns: googleReady,
}
