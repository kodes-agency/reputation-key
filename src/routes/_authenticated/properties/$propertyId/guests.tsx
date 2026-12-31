import { NAV_LABEL } from '#/components/layout/nav-labels'
import { useEffect } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { z } from 'zod/v4'
import { PageState } from '#/components/layout/page-state'
import { noticeProps } from '#/components/layout/route-notice-copy'
import {
  SignedOutRedirect,
  useGuardedRouteError,
} from '#/components/layout/use-guarded-route-error'
import { PropertyGuestVoicePage } from '#/contexts/ai/guest-voice/ui/property-guest-voice-page'
import {
  guestVoiceReaderScope,
  isGuestVoiceSessionChange,
  useGuestVoicePageRead,
} from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { can } from '#/shared/domain/permissions'
import {
  GUEST_VOICE_RANGES,
  guestVoiceRangeSearch,
  type GuestVoiceRange,
} from '#/shared/dashboard/dashboard-range'
import { daysBetween } from '#/shared/domain/local-days'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { tenantScope } from '#/shared/queries/tenant-scope'
import {
  guestVoiceGoalOf,
  guestVoicePageContent,
  guestVoiceV2RangeOf,
} from './-guest-voice-page'
import { ratingGoalCardQuery } from './goals/-rating-goal-queries'
import {
  guestVoiceDetailSearch,
  type GuestVoiceDetailSearch,
} from './-guest-voice-search'
import { guestVoiceDetailTarget, guestVoiceDetailParams } from './-guest-voice-details'
import { guestVoiceFns } from './-guest-voice-fns'
import { propertyGuestVoiceGoogleQuery } from './-guest-voice-queries'
import { GuestVoiceRouteDetails } from './-guest-voice-route-details'

export const propertyGuestsSearchSchema = z
  .object({
    range: guestVoiceRangeSearch,
    ...guestVoiceDetailSearch,
    // Distinguish broken evidence links from ordinary visits without dates.
    dates: guestVoiceDetailSearch.dates.nullable().catch(null),
  })
  .transform((search) => {
    const { dates, range } = search
    const invalid = { range: 'auto', dates: null, detail: undefined } as const
    if (dates === null) return invalid
    if (dates === undefined) return search
    // A dated link has a fixed window even when a bookmark lost its preset.
    const days = daysBetween(dates.startLocalDate, dates.endLocalDate) + 1
    const window = GUEST_VOICE_RANGES.find((preset) => preset === `${days}d`)
    if (!window || (range !== 'auto' && range !== 'all' && range !== window)) {
      return invalid
    }
    return { ...search, range: window }
  })

/**
 * Guest voice. One shared page read per visit (the Overview reads the same automatic
 * window): the loader reads the range the address names, the page counts that read
 * once and keeps reading while the selected period still has work.
 */
export const Route = createFileRoute('/_authenticated/properties/$propertyId/guests')({
  staticData: { page: { title: NAV_LABEL.guests, tier: 'dashboard', under: 'property' } },
  validateSearch: propertyGuestsSearchSchema,
  beforeLoad: ({ context }) => {
    const { role } = context
    if (!can(role, 'dashboard.read'))
      throw roleUnavailable(NAV_LABEL.guests, 'properties')
  },
  staleTime: 60_000,
  // The range is not a loader dependency. The loader
  // reads the one the URL names when the page is entered, and a later range is read
  // by the page itself, so choosing a range never swaps the page for its skeleton.
  // A refusal is the route's error; any other failure is the page's to show.
  loader: async ({ params: { propertyId }, location, context }) => {
    const { range, dates } = propertyGuestsSearchSchema.parse(location.search ?? {})
    if (dates === null) return
    await (
      await import('./-guest-voice-queries')
    ).loadPropertyGuestVoicePage(context.queryClient, {
      scope: tenantScope(context),
      propertyId,
      range,
      dates,
    })
  },
  component: PropertyGuestsRoute,
})

function PropertyGuestsRoute() {
  const { propertyId } = Route.useParams()
  const search = Route.useSearch()
  if (search.dates === null) {
    return (
      <PageState
        kind="unavailable"
        tier="dashboard"
        title={NAV_LABEL.guests}
        heading="This link has an invalid period"
        reason="Open Customer voice to choose another period."
        back={{ to: `/properties/${propertyId}/guests`, label: 'Back to Customer voice' }}
      />
    )
  }
  return (
    <GuestVoicePeriod
      propertyId={propertyId}
      search={{ ...search, dates: search.dates }}
    />
  )
}

function GuestVoicePeriod({
  propertyId,
  search,
}: Readonly<{
  propertyId: string
  search: GuestVoiceDetailSearch & { range: GuestVoiceRange }
}>) {
  // Guest voice has no "All time": a bookmark that still says so is the automatic
  // window, on the page and in the address.
  const range = guestVoiceV2RangeOf(search.range)
  const target = guestVoiceDetailTarget(search)
  const navigate = Route.useNavigate()
  const detailChange = (next: typeof target, options?: { replace: boolean }) => {
    void navigate({
      search: (previous) => ({ ...previous, ...guestVoiceDetailParams(next) }),
      replace: options?.replace,
    })
  }
  useEffect(() => {
    const normalized = { ...guestVoiceDetailParams(target), range }
    if (
      Object.entries(normalized).some(
        ([key, value]) => search[key as keyof typeof normalized] !== value,
      )
    ) {
      void navigate({
        search: (previous) => ({ ...previous, ...normalized }),
        replace: true,
      })
    }
  }, [target, range, search, navigate])
  const { data: propertyData } = useSuspenseQuery(propertyQuery(propertyId))
  const tenant = useTenantScope()
  const reading = useGuestVoicePageRead({
    scope: tenant,
    propertyId,
    range,
    dates: search.dates,
    getPage: guestVoiceFns.getGuestVoicePage,
    entry: 'loader',
    keepPreviousRange: true,
  })
  // The rating goal and Google's figures are their own reads: shown whatever Guest
  // voice's state. A read that fails (no goal, no permission, the capability off)
  // leaves the page without the line, never in an error.
  const goalCard = useQuery({ ...ratingGoalCardQuery(propertyId), retry: false })
  const google = useQuery(propertyGuestVoiceGoogleQuery(propertyId))

  // A refusal while the page is open: the reader has cleared the property in both
  // views; nothing of Guest voice is drawn behind the refusal.
  if (reading.status === 'denied') return <GuestVoiceDenied error={reading.error} />

  const onRangeChange = (value: GuestVoiceRange) => {
    // A window on the page, not a place: replace, so arrowing through the
    // segments (a radio group chooses on focus) is no history entry per step.
    void navigate({
      search: (previous) => ({
        ...previous,
        range: value,
        dates: undefined,
        ...guestVoiceDetailParams(null),
      }),
      replace: true,
    })
  }
  const header = {
    propertyId,
    propertyName: propertyData.property.name,
    businessFamily: propertyData.property.businessFamily,
    range,
    onRangeChange,
    ratingGoal: guestVoiceGoalOf(goalCard.data),
    googleNumbers: google.data,
  }
  const scope = guestVoiceReaderScope(tenant)
  if (reading.status !== 'ready' || !scope) {
    return <PropertyGuestVoicePage {...header} content={guestVoicePageContent(reading)} />
  }
  return (
    <GuestVoiceRouteDetails
      scope={scope}
      propertyId={propertyId}
      range={reading.shownRange}
      dates={search.dates}
      page={reading.answer}
      readNumber={reading.readNumber}
      pageFetching={reading.fetching}
      busy={reading.busy}
      target={target}
      onTargetChange={detailChange}
      refreshPage={reading.recheck}
    >
      {(extras) => (
        <PropertyGuestVoicePage
          {...header}
          pendingRange={reading.busy ? range : undefined}
          busy={reading.busy}
          content={guestVoicePageContent(reading, extras)}
        />
      )}
    </GuestVoiceRouteDetails>
  )
}

/**
 * Access went while the page was open, or the session changed its Organization. The
 * route guard runs as on any route failure (an ended session signs in again, a
 * refusal forgets the shell's checks, nothing expected is reported), and the page
 * draws the canonical refusal: no Guest voice data and no borrowed trail, only a way
 * back. A first entry keeps the loader's refusal and the route's own boundary.
 */
function GuestVoiceDenied({ error }: Readonly<{ error: unknown }>) {
  const guarded = useGuardedRouteError(error)
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const sessionChanged = isGuestVoiceSessionChange(error)
  useEffect(() => {
    // The shell asks the server again at the next navigation, which sends an account
    // left without an Organization to its own page.
    if (sessionChanged) invalidateShellContext(queryClient)
  }, [sessionChanged, queryClient])
  if (guarded.signedOut) return <SignedOutRedirect />
  if (guarded.reloading)
    return <PageState kind="loading" title={NAV_LABEL.guests} tier="dashboard" />
  const access = { canOpenProperties: can('property.admin') }
  const notice = sessionChanged
    ? noticeProps({ cause: 'property' }, access)
    : noticeProps({ cause: 'role', title: NAV_LABEL.guests, back: 'properties' }, access)
  return <PageState {...notice} tier="dashboard" />
}
