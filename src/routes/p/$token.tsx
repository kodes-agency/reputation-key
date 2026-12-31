import { createFileRoute } from '@tanstack/react-router'
import {
  queryOptions,
  useMutationState,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod/v4'
import { guestLocaleSchema } from '#/shared/domain-schemas/guest-locale-schemas'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import {
  correctGuestResponseFn,
  selectSecondaryLinkFn,
  selectGoogleReviewFn,
  startNewGuestResponseFn,
  submitPrivateFeedbackFn,
  submitGuestResponseFn,
  withdrawPrivateFeedbackFn,
  withdrawGuestResponseFn,
} from '#/contexts/guest/server/public'
import { getPublicPortal, recordScanFn } from '#/contexts/guest/server/guest-scans'
import {
  GuestPageCheck,
  GuestVisitEnded,
  type EndedAction,
  type GuestPageRetry,
  ImmersivePublicPortal,
} from '#/contexts/guest/page/ui/public-portal/immersive/immersive-public-portal'
import { guestPageHead } from '#/contexts/guest/page/ui/guest-page-head'
import { PortalUnavailable } from '#/contexts/guest/page/ui/portal-unavailable'
import type { PortalUnavailableCopy } from '#/contexts/guest/page/ui/portal-unavailable-copy'
import { PortalUnavailableInBrowserLanguage } from '#/contexts/guest/page/ui/portal-unavailable-in-browser-language'
import { guestKeys } from '#/shared/queries/query-keys'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import { isServerFunctionError } from '#/shared/auth/server-function-error'
import {
  formAvailability,
  isUnavailablePosture,
  noteFailureAction,
  publicPortalQuery as guestPageQuery,
  type GuestPageData,
} from '#/contexts/guest/page/ui/guest-page-data'
import { useServerFn } from '@tanstack/react-start'
import { useActionMutation } from '#/components/hooks/use-action-mutation'

// The public UUID is only a channel marker. The server binds it to the stable
// address and exact live publication before it can qualify an observation.
const publicPortalQuery = (token: string, locale?: GuestLocale) =>
  guestPageQuery(getPublicPortal, token, locale)

const portalSearchSchema = z.object({
  accessArtifact: z.uuid().optional().catch(undefined),
  locale: guestLocaleSchema.optional().catch(undefined),
})

/**
 * The words of the unavailable page, in the language the visitor's browser asks
 * for (`loadUnavailableCopy`); null is English. Loaded with the page's data, so
 * the server renders them, and from a chunk of its own, so the route's
 * first-paint code carries none of it. A chunk that fails to load leaves the
 * English page.
 */
const unavailableCopyQuery = () =>
  queryOptions({
    queryKey: [...guestKeys.all, 'unavailable-copy'] as const,
    queryFn: (): Promise<PortalUnavailableCopy | null> =>
      import('./-unavailable-copy').then(
        (module) => module.loadUnavailableCopy(),
        () => null,
      ),
    staleTime: 5 * 60 * 1000,
  })

export const Route = createFileRoute('/p/$token')({
  validateSearch: portalSearchSchema,
  loaderDeps: ({ search }) => ({ locale: search.locale }),
  staleTime: 5 * 60 * 1000,
  loader: async ({ context, params, deps }): Promise<GuestPageData | null> => {
    const data = await context.queryClient.ensureQueryData(
      publicPortalQuery(params.token, deps.locale),
    )
    // Warm the unavailable page's words, so the server renders them in the
    // visitor's language rather than suspending on them.
    if (!data) await context.queryClient.ensureQueryData(unavailableCopyQuery())
    return data
  },
  head: ({ loaderData }) => guestPageHead(loaderData?.portal ?? null),
  notFoundComponent: PortalUnavailableInBrowserLanguage,
  errorComponent: PortalUnavailableInBrowserLanguage,
  component: PublicPortalPage,
})

type Verification = EndedAction | 'restart'
type VerifyVisit = (action: Verification, onlyOnVisitChange?: boolean) => Promise<void>

function submittedNonce(variables: unknown) {
  if (!variables || typeof variables !== 'object' || !('data' in variables)) return null
  const { data } = variables
  return data && typeof data === 'object' && 'csrfNonce' in data ? data.csrfNonce : null
}

const receiptWrites = (token: string) =>
  guestKeys.publicPortal({ token, action: 'response' })

// Keep the check above the keyed view. A new nonce retires the whole form.
// Carry just the attempted operation across a change of visit, never its text.
function useVisitCheck(
  token: string,
  locale: GuestLocale | undefined,
  data: GuestPageData | null,
  error: unknown,
) {
  const client = useQueryClient()
  // The keyed view may already be gone when its POST returns. Observe only
  // the visit it belongs to so the next guest never starts editing under it.
  const writers = useMutationState({
    filters: { mutationKey: receiptWrites(token), status: 'pending' },
    select: (mutation) => submittedNonce(mutation.state.variables),
  })
  const [pending, setPending] = useState<{
    token: string
    nonce: string
    servedAt: string
    action: Verification
  }>()
  const [replaced, setReplaced] = useState<{
    token: string
    previous: string
    action: Verification
  }>()
  const nonce = data?.guestSession.csrfNonce
  const { visitEnded, deliveredAfterEnd } = useEndedVisit(nonce, error)
  if (replaced && replaced.token !== token) setReplaced(undefined)
  const { channel, retired, wasRetired } = useGuestRestartChannel(token, nonce)
  if (
    pending &&
    (pending.token !== token ||
      pending.servedAt !== data?.servedAt ||
      pending.nonce !== nonce)
  ) {
    setPending(undefined)
    if (pending.token === token && nonce && pending.nonce !== nonce) {
      setReplaced({ token, previous: pending.nonce, action: pending.action })
    }
  }
  useEffect(() => {
    if (replaced?.action === 'restart' && replaced.token === token)
      announceRestart(replaced.previous)
  }, [replaced, token])

  const verify: VerifyVisit = async (action, onlyOnVisitChange = false) => {
    if (!data || !nonce) return
    const state = client.getQueryState(publicPortalQuery(token, locale).queryKey)
    const cached = state?.data
    if (action === 'sent') {
      if (deliveredAfterEnd(cached?.guestSession.csrfNonce, state?.error))
        setReplaced({ token, previous: nonce, action })
      return
    }
    // A focus read can win the race with a refused write. The refusal
    // belongs to the old visit even if the new one has its own receipt.
    if (cached && cached.guestSession.csrfNonce !== nonce) {
      setReplaced({ token, previous: nonce, action })
      return
    }
    // Local validation, rate limiting and retired handlers keep their own
    // recovery on an unchanged page. A pending read can still replace it.
    if (
      onlyOnVisitChange &&
      cached &&
      !state.isInvalidated &&
      state.fetchStatus === 'idle'
    )
      return
    setPending({ token, nonce, action, servedAt: cached?.servedAt ?? data.servedAt })
    // A failed read also invalidates the query. A retry already in flight
    // can predate the write. Only a known restart can reuse that read.
    if (!cached || onlyOnVisitChange || wasRetired()) return
    await client.invalidateQueries({ queryKey: guestKeys.publicPortal({ token }) })
  }
  // A different portal can end the visit without a restart signal. A known
  // restart also proves the visit ended if a deploy blocks the next read.
  // An unread result belongs to this tab and portal. A later restart can
  // replace the receipt behind the notice, but only Got it dismisses it.
  const outcome =
    (visitEnded || (retired && staleTab.isStale()) ? pending?.action : undefined) ??
    replaced?.action
  return {
    channel,
    retired,
    wasRetired,
    verify,
    verifying: pending?.action,
    visitEnded,
    previousWrite: writers.some((writer) => visitEnded || retired || writer !== nonce),
    ended: outcome === 'restart' ? undefined : outcome,
    acknowledge: () => {
      setPending(undefined)
      setReplaced(undefined)
    },
  }
}

function announceRestart(previous: string) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(`guest-restart-${previous}`)
  channel.postMessage('restart')
  channel.close()
}

const isEndedVisit = (error: unknown) =>
  isServerFunctionError(error) && error.code === 'invalid_session'

// Keep the ended visit covered even if a later focus check fails offline.
function useEndedVisit(nonce: string | undefined, error: unknown) {
  const [endedNonce, setEndedNonce] = useState<string>()
  const ended = isEndedVisit(error)
  if (ended && nonce !== endedNonce) setEndedNonce(nonce)
  // A successful POST may finish in an older render, after a portal switch
  // has hidden its form. Confirm delivery without reviving the note.
  const lastEnded = useRef<string>(undefined)
  useEffect(() => {
    lastEnded.current = endedNonce
  }, [endedNonce])
  return {
    visitEnded: ended || (!!nonce && nonce === endedNonce),
    deliveredAfterEnd: (current: string | undefined, failure: unknown) =>
      current === nonce && (lastEnded.current === nonce || isEndedVisit(failure)),
  }
}

// A read can arrive after a second restart, before this tab subscribed to
// the replacement visit. Check even an empty form before enabling it. An
// explicit local restart already has a fresh visit from the write itself.
function useVerifiedGuestPage(
  token: string,
  locale: GuestLocale | undefined,
  localRestart?: string,
) {
  const [visit, setVisit] = useState<{ nonce: string | undefined; read?: number }>()
  const checkingReplacement = visit?.read !== undefined
  // Only an explicit navigation may replace a visit or choose its language.
  // A delayed send or a background refresh can outlive a portal switch
  // even when no other tab has signalled a restart.
  const options = guestPageQuery(
    (input) =>
      getPublicPortal({
        ...input,
        data: { ...input.data, readMode: checkingReplacement ? 'verify' : 'refresh' },
      }),
    token,
    locale,
  )
  const queryClient = useQueryClient()
  const canRefresh = () =>
    queryClient.isMutating({
      mutationKey: guestKeys.publicPortal({ token }),
      exact: true,
    }) === 0
  const query = useSuspenseQuery({
    ...options,
    // A later failure must not mask a definitive end to the visit.
    retry: (count, error) => !isEndedVisit(error) && count < 1,
    // A document can arrive after another tab has already sent the restart
    // signal. Check the current cookie before showing a recovered receipt.
    refetchOnMount: (query) => (query.state.data?.response ? 'always' : true),
    refetchOnWindowFocus: canRefresh,
    refetchOnReconnect: canRefresh,
  })
  const { data, refetch } = query
  const nonce = data?.guestSession.csrfNonce
  const state = useVisitCheck(token, locale, data, query.error)
  const { visitEnded } = state
  const covered = state.previousWrite || state.ended !== undefined
  // Only a successful read advances the count. Keep the form covered
  // through a failed check, a pause and any retries.
  const read = queryClient.getQueryState(options.queryKey)?.dataUpdateCount
  if (!visit || visit.nonce !== nonce) {
    setVisit(
      visit && nonce && nonce !== localRestart && read !== undefined
        ? { nonce, read }
        : { nonce },
    )
  } else if (checkingReplacement && visit.read !== read) {
    setVisit(covered && read !== undefined ? { nonce, read } : { nonce })
  }
  const checkRestarts = useGuestPageSignals(token, refetch)
  useEffect(() => {
    if (covered || visit?.read === undefined) return
    // Recheck after Got it. If another page opens while the answer is
    // in flight, replace that read before it can uncover the old receipt.
    const opened =
      typeof BroadcastChannel === 'undefined'
        ? undefined
        : new BroadcastChannel('guest-pages')
    const check = () => void refetch()
    if (opened)
      opened.onmessage = (event) => {
        if (event.data === 'opened') check()
      }
    check()
    return () => opened?.close()
  }, [covered, visit, refetch])
  return { query, state, checkingReplacement, visitEnded, checkRestarts }
}

// A concurrent restart may have replaced a visit we never saw. Tell peers
// to check their own visit without assuming which one ended. The message
// carries no address or guest data.
function useGuestPageSignals(token: string, refetch: () => Promise<unknown>) {
  const pages = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('guest-pages')
    pages.current = channel
    channel.onmessage = (event) => {
      if (event.data === 'recheck') void refetch()
    }
    channel.postMessage('opened')
    return () => {
      pages.current = null
      channel.close()
    }
  }, [token, refetch])
  return useCallback(() => {
    pages.current?.postMessage('recheck')
    void refetch()
  }, [refetch])
}

/**
 * Keep the query and its session key together so a second start-over
 * cannot render the next key against the previous guest's props.
 */
function PublicPortalPage() {
  const { token } = Route.useParams()
  const { locale } = Route.useSearch()
  const [restart, setRestart] = useState<{ nonce: string; journey: string }>()
  const { query, state, checkingReplacement, visitEnded, checkRestarts } =
    useVerifiedGuestPage(token, locale, restart?.nonce)
  const { data, isFetchedAfterMount, isRefetchError, isFetching, isPaused, refetch } =
    query
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])
  const { channel, retired, verify, verifying, ended, acknowledge, previousWrite } = state
  const [arrival] = useState(data?.servedAt)
  if (!data) return <UnavailableInVisitorLanguage />
  if (previousWrite) return <GuestPageCheck immersive={data.immersive} pack={data.pack} />
  if (ended)
    return (
      <GuestVisitEnded
        immersive={data.immersive}
        pack={data.pack}
        action={ended}
        onContinue={acknowledge}
      />
    )
  // A retry can itself discover the deployment. First let that read arm the
  // tab, so the guest can recover a note before a second press reloads it.
  const stale = staleTab.isStale()
  const refresh = () => {
    if (visitEnded) {
      window.location.reload()
      return
    }
    void refetch({ cancelRefetch: false })
  }
  const retry = stale ? () => staleTab.tryAgain(refresh) : refresh
  // A retired visit stays covered through failed reads and retries, even
  // if the old receipt remains in the query cache.
  if (
    retired ||
    visitEnded ||
    checkingReplacement ||
    (data.response &&
      data.servedAt === arrival &&
      (!isFetchedAfterMount || isRefetchError))
  )
    return (
      <GuestPageCheck
        immersive={data.immersive}
        pack={data.pack}
        onRetry={
          isPaused || isRefetchError || (retired && !isFetching) ? retry : undefined
        }
        retrying={isFetching}
      />
    )
  // The file-route match is reused when only the token parameter changes.
  // Remount the complete guest journey so a prior Portal's response receipt,
  // CSRF nonce, rating draft, and analytics state cannot cross that boundary.
  const { csrfNonce } = data.guestSession
  const journey = restart?.nonce === csrfNonce ? restart.journey : csrfNonce
  return (
    <PublicPortalView
      key={`${token}:${journey}`}
      token={token}
      data={data}
      verify={verify}
      wasRetired={state.wasRetired}
      checkRestarts={checkRestarts}
      verifying={verifying}
      check={{ onRetry: retry, retrying: isFetching, stale, failed: isRefetchError }}
      onRestart={(nonce) => {
        channel.current?.postMessage('restart')
        setRestart({ nonce, journey })
      }}
    />
  )
}

/**
 * The unavailable page in the language the server read from the visitor's
 * request, ready before the first render (`unavailableCopyQuery`).
 */
function UnavailableInVisitorLanguage() {
  const { data: copy } = useSuspenseQuery(unavailableCopyQuery())
  return <PortalUnavailable copy={copy ?? undefined} />
}

// Only tabs showing this session need to retire a visible receipt. No guest
// data travels in the message, and the sender keeps its confirmation.
function useGuestRestartChannel(token: string, nonce: string | undefined) {
  const channel = useRef<BroadcastChannel | null>(null)
  const [retired, setRetired] = useState<string>()
  // A mutation may still call the verification function from an older render.
  const retiredNonce = useRef<string>(undefined)
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!nonce || typeof BroadcastChannel === 'undefined') return
    const active = new BroadcastChannel(`guest-restart-${nonce}`)
    active.onmessage = () => {
      // Invalidate without emptying the active query. Suspense would throw
      // on a failed restart read and unmount the pending action's result.
      retiredNonce.current = nonce
      setRetired(nonce)
      void queryClient.invalidateQueries({ queryKey: guestKeys.publicPortal({ token }) })
    }
    channel.current = active
    return () => {
      channel.current = null
      active.close()
    }
  }, [nonce, queryClient, token])
  return {
    channel,
    retired: !!nonce && retired === nonce,
    wasRetired: () => !!nonce && retiredNonce.current === nonce,
  }
}

// A gateway can reply with JSON outside the server-function envelope. A
// resolved promise alone does not confirm that the guest's action landed.
function withReceipt<Input, Output extends { hasPrivateFeedback: boolean }>(
  send: (input: Input) => Promise<Output>,
  requireNote = false,
) {
  return async (input: Input) => {
    const receipt = await send(input)
    if (
      typeof receipt?.hasPrivateFeedback !== 'boolean' ||
      (requireNote && !receipt.hasPrivateFeedback)
    )
      throw new Error('Missing guest response receipt')
    return receipt
  }
}

function noteRecovery(
  check: GuestPageRetry & { failed: boolean },
  error: unknown,
  verifying: Verification | undefined,
): GuestPageRetry | undefined {
  // A removed POST can be the first sign of an update, even with a healthy
  // page read. The guest sees the copy step before choosing to reload.
  if (error && noteFailureAction(error) === 'reload')
    return {
      stale: true,
      retrying: check.retrying,
      onRetry: () => window.location.reload(),
    }
  if (check.failed || verifying)
    return { ...check, noteUnconfirmed: verifying === 'confirm' }
  return undefined
}

// fallow-ignore-next-line complexity
function PublicPortalView({
  token,
  data,
  check,
  verify,
  wasRetired,
  checkRestarts,
  verifying,
  onRestart,
}: Readonly<{
  token: string
  data: GuestPageData
  check: GuestPageRetry & { failed: boolean }
  verify: VerifyVisit
  wasRetired: () => boolean
  checkRestarts: () => void
  verifying?: Verification
  onRestart: (nonce: string) => void
}>) {
  const { accessArtifact, locale } = Route.useSearch()
  const queryClient = useQueryClient()
  const { csrfNonce } = data.guestSession
  // A lost response may follow a committed write. Check the signed visit
  // before enabling another attempt, without replaying the command.
  const mutationKey = receiptWrites(token)
  const checkRating = { mutationKey, onError: () => verify('rating') }
  const submitResponse = useActionMutation(
    withReceipt(useServerFn(submitGuestResponseFn)),
    checkRating,
  )
  const correctResponse = useActionMutation(
    withReceipt(useServerFn(correctGuestResponseFn)),
    checkRating,
  )
  const startNewResponseAction = useActionMutation(useServerFn(startNewGuestResponseFn), {
    mutationKey: guestKeys.publicPortal({ token }),
  })
  const withdrawResponse = useActionMutation(
    withReceipt(useServerFn(withdrawGuestResponseFn)),
    { mutationKey, onError: () => verify('remove-all') },
  )
  const withdrawPrivateFeedback = useActionMutation(
    withReceipt(useServerFn(withdrawPrivateFeedbackFn)),
    { mutationKey, onError: () => verify('remove-note') },
  )
  const submitPrivateFeedback = useActionMutation(
    withReceipt(useServerFn(submitPrivateFeedbackFn), true),
    {
      mutationKey,
      onSuccess: () => verify('sent'),
      onError: async (error) => {
        const action = noteFailureAction(error)
        if (action === 'confirm' || action === 'refresh') await verify(action)
        else await verify('refresh', true)
      },
    },
  )
  const selectGoogleReview = useActionMutation(useServerFn(selectGoogleReviewFn), {
    // Google may have been disconnected since arrival. Ask for the current
    // guest path rather than guessing from the deliberately opaque refusal.
    onError: async (error) => {
      if (isUnavailablePosture(error)) {
        await queryClient.invalidateQueries({
          queryKey: guestKeys.publicPortal({ token }),
        })
      }
    },
  })
  const selectSecondaryLink = useActionMutation(useServerFn(selectSecondaryLinkFn))
  const recordScan = useServerFn(recordScanFn)
  const startNewResponse = useCallback(
    async (input: Parameters<typeof startNewResponseAction>[0]) => {
      const key = publicPortalQuery(token, locale).queryKey
      const superseded = () =>
        wasRetired() ||
        queryClient.getQueryData(key)?.guestSession.csrfNonce !== csrfNonce
      // An offline press may resume after a different visit has loaded.
      // Leave that visit's verification running.
      if (superseded())
        throw Object.assign(new Error('Guest visit ended'), { status: 409 })
      const portal = { queryKey: guestKeys.publicPortal({ token }) }
      await queryClient.cancelQueries(portal)
      let nextSession
      try {
        nextSession = await startNewResponseAction(input)
        if (!nextSession?.csrfNonce) throw new Error('Missing guest session')
      } catch (error) {
        // The browser may have received the new visit before losing the body.
        // Capture overlap before verification itself can change the visit.
        const overlapped = superseded()
        await verify('restart')
        if (overlapped) checkRestarts()
        throw error
      }
      // Delivery order does not tell us which restart the server issued last.
      if (superseded()) {
        checkRestarts()
        return nextSession
      }
      queryClient.setQueriesData<GuestPageData | null>(portal, (cached) =>
        cached?.guestSession.csrfNonce === csrfNonce
          ? {
              ...cached,
              guestSession: { csrfNonce: nextSession.csrfNonce },
              response: null,
            }
          : cached,
      )
      onRestart(nextSession.csrfNonce)
      return nextSession
    },
    [
      queryClient,
      startNewResponseAction,
      token,
      locale,
      csrfNonce,
      wasRetired,
      checkRestarts,
      onRestart,
      verify,
    ],
  )

  // Visit analytics is a core portal function. The disclosure invokes this once
  // per portal/browser session; the server owns authoritative session dedupe and
  // layered abuse controls.
  const recordPortalVisit = useCallback(async () => {
    const result = await recordScan({
      data: { token, csrfNonce, accessArtifactId: accessArtifact ?? null },
    })
    if (result.success) return 'recorded' as const
    return result.retryable ? ('retryable' as const) : ('settled' as const)
  }, [recordScan, token, csrfNonce, accessArtifact])

  return (
    <ImmersivePublicPortal
      token={token}
      check={noteRecovery(check, submitPrivateFeedback.error, verifying)}
      accessArtifactId={accessArtifact}
      pack={data.pack}
      immersive={data.immersive}
      selectedLocale={data.localization.selectedLocale}
      availableLocales={data.localization.availableLocales}
      googleReview={data.reviewGateway.googleReview}
      skipPrivateRating={data.reviewGateway.skipPrivateRating}
      csrfNonce={csrfNonce}
      initialResponse={data.response}
      availability={formAvailability[data.responseForm.availability]}
      servedAt={data.servedAt}
      actions={{
        submitResponse,
        correctResponse,
        startNewResponse,
        submitPrivateFeedback,
        selectGoogleReview,
        withdrawResponse,
        withdrawPrivateFeedback,
        selectSecondaryLink,
      }}
      onPortalVisit={recordPortalVisit}
    />
  )
}
