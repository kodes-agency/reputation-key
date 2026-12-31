// The batch "Review & publish" of the Property look: reads the review of every
// live portal (only while the dialog is open), lets the manager leave a ready
// portal out, publishes the rest, and keeps what came of it. A portal that
// could not be published stays on the list to try again; one that was is not
// asked twice. The page-level pieces (which portals, who may publish) come in as
// props; this owns the dialog's own state.

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type {
  PortalReview,
  PublishPortalsChangesResult,
} from '#/contexts/portal/application/portal-management-contracts'
import type { Action } from '#/components/hooks/use-action'
import { portalKeys } from '#/shared/queries/query-keys'
import {
  mapWithConcurrency,
  mergeRun,
  publishInBatches,
  type RunRecord,
} from './property-look-batch-run'
import {
  batchEntryOf,
  idsToPublish,
  PUBLISH_BATCH_SIZE,
  startsLeftOut,
  type BatchEntry,
} from './property-look-batch-rules'
import type { AffectedPortalRow } from './property-look-rules'

/** The review read, as a route hands it in (a server function takes its input as `data`). */
export type PortalReviewReader = (args: {
  data: { portalId: string }
}) => Promise<PortalReview>

/** `publishPortalsChanges`, as a route hands it in. */
export type PublishPortalsAction = Action<
  {
    data: {
      portals: { portalId: string; reviewedDigest: string; reviewedActivation?: number }[]
    }
  },
  PublishPortalsChangesResult
>

type Outcome = PublishPortalsChangesResult[number]
type Ready = Extract<BatchEntry, { kind: 'ready' }>

function sameReview(previous: Ready, current: Ready): boolean {
  return (
    current.version === previous.version &&
    current.reviewDigest === previous.reviewDigest &&
    // Omitted links are outside the digest. A changed warning needs a new choice.
    current.mix.omissionWarning === previous.mix.omissionWarning &&
    current.reviewedActivation === previous.reviewedActivation
  )
}

/** How many reviews are read at once: a review reads several tables, and a Property may have fifty portals. */
const REVIEW_CONCURRENCY = 4

export type BatchRow = Readonly<{ row: AffectedPortalRow; entry: BatchEntry }>

/** What a run left: the portals sent, what each answered, and the request that failed, if one did. */
export type DoneRun = RunRecord<Outcome> &
  Readonly<{
    status: 'done'
    /** The portals of the request that failed as a whole: they may have been published. */
    unconfirmed: readonly string[]
    error: unknown
  }>

export type BatchPhase =
  | Readonly<{ status: 'reviewing'; previous?: DoneRun }>
  /**
   * A request is in flight. On a retry `previous` is what the run before it
   * showed, which stays on screen with the retried portals marked in progress.
   */
  | Readonly<{
      status: 'publishing'
      sending: readonly string[]
      previous: DoneRun | null
    }>
  | DoneRun

type Args = Readonly<{
  propertyId: string
  live: readonly AffectedPortalRow[]
  getPortalReview: PortalReviewReader
  publishPortals: PublishPortalsAction
}>

export function usePropertyLookBatch({
  propertyId,
  live,
  getPortalReview,
  publishPortals,
}: Args) {
  const ids = useMemo(() => live.map((row) => row.portalId), [live])
  const [run, setRun] = useState<BatchPhase>({ status: 'reviewing' })
  const reviews = useQuery({
    // Keep the reviewed inputs pinned during a run. Reconciliation checks the
    // current draft separately and never upgrades the user's selection.
    enabled: run.status === 'reviewing',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryKey: portalKeys.lookReviewOf(propertyId, ids.join(',')),
    queryFn: () =>
      mapWithConcurrency(ids, REVIEW_CONCURRENCY, async (portalId) => {
        try {
          return { portalId, review: await getPortalReview({ data: { portalId } }) }
        } catch {
          // One portal that cannot be read does not hide the others.
          return { portalId, review: null }
        }
      }),
    // A review is a decision about what to publish: read it again every time the
    // dialog opens, and never show the one from the last opening.
    staleTime: Infinity,
    gcTime: 0,
  })
  // A tick approves this particular review. An explicit exclusion (null)
  // stays in force even if the draft changes while the dialog is open.
  const [choices, setChoices] = useState<ReadonlyMap<string, Ready | null>>(
    () => new Map(),
  )
  const order = ids

  const rows: readonly BatchRow[] | null = useMemo(() => {
    if (reviews.data === undefined) return null
    const byId = new Map(reviews.data.map((item) => [item.portalId, item.review]))
    return live.map((row) => ({
      row,
      entry: batchEntryOf(byId.get(row.portalId) ?? null),
    }))
  }, [reviews.data, live])

  const leftOut: ReadonlySet<string> = useMemo(
    () =>
      new Set(
        (rows ?? [])
          .filter(({ row, entry }) => {
            if (entry.kind !== 'ready') return false
            const choice = choices.get(row.portalId)
            if (choice === undefined) return startsLeftOut(entry)
            return choice === null || !sameReview(choice, entry)
          })
          .map((item) => item.row.portalId),
      ),
    [rows, choices],
  )

  /** The digest each ready portal was reviewed at: a publish is held to it. */
  const reviewedEntryOf = useMemo(
    () =>
      new Map(
        (rows ?? []).flatMap((item) =>
          item.entry.kind === 'ready' ? [[item.row.portalId, item.entry] as const] : [],
        ),
      ),
    [rows],
  )

  const toggle = (portalId: string) => {
    const review = reviewedEntryOf.get(portalId)
    if (!review) return
    setChoices((current) =>
      new Map(current).set(portalId, leftOut.has(portalId) ? review : null),
    )
  }

  const send = async (
    sending: readonly string[],
    before: RunRecord<Outcome>,
    previous: DoneRun | null,
  ) => {
    setRun({ status: 'publishing', sending, previous })
    const result = await publishInBatches(
      sending,
      (batch) =>
        publishPortals({
          data: {
            portals: batch.map((portalId) => ({
              portalId,
              reviewedDigest: reviewedEntryOf.get(portalId)?.reviewDigest ?? '',
              ...(reviewedEntryOf.get(portalId)?.reviewedActivation !== undefined
                ? {
                    reviewedActivation: reviewedEntryOf.get(portalId)?.reviewedActivation,
                  }
                : {}),
            })),
          },
        }),
      PUBLISH_BATCH_SIZE,
    )
    setRun({ status: 'done', ...mergeRun(before, sending, result, order) })
  }

  const publishable =
    rows === null
      ? []
      : idsToPublish(
          rows.map((item) => ({ portalId: item.row.portalId, entry: item.entry })),
          leftOut,
        )
  /** After a run: what did not go through (failed, or never answered), to try again. */
  const retryable =
    run.status !== 'done'
      ? []
      : run.attempted.filter((id) => {
          const outcome = run.outcomes.find((o) => o.portalId === id)
          return outcome === undefined || outcome.outcome === 'failed'
        })
  /** Of those, the portals of requests that were never sent (the failed request's are `unconfirmed`). */
  const untried =
    run.status !== 'done'
      ? 0
      : retryable.filter(
          (id) =>
            !run.unconfirmed.includes(id) && !run.outcomes.some((o) => o.portalId === id),
        ).length

  // A dropped reply does not tell us which publications committed. Read
  // again before offering another publication. Carry forward a tick only if
  // we can prove it is for the same pending draft and live activation.
  const recheck = async () => {
    if (run.status !== 'done') return
    const checked = await reviews.refetch()
    if (!checked.isSuccess) return
    const reconciled = new Map<string, Ready | null>()
    for (const { portalId, review } of checked.data) {
      const previous = reviewedEntryOf.get(portalId)
      const current = batchEntryOf(review)
      const keep =
        retryable.includes(portalId) &&
        previous !== undefined &&
        current.kind === 'ready' &&
        sameReview(previous, current) &&
        !startsLeftOut(current)
      reconciled.set(portalId, keep ? current : null)
    }
    setChoices(reconciled)
    setRun({ status: 'reviewing', previous: run })
  }
  const publish = async () => {
    if (run.status !== 'reviewing' || reviews.isFetching) return
    const previous = run.previous ?? null
    // Keep confirmed results. The refreshed list already explains everything
    // else, including a timed-out portal found to be up to date.
    const outcomes = previous?.outcomes.filter((item) => item.outcome !== 'failed') ?? []
    await send(
      publishable,
      { attempted: outcomes.map((item) => item.portalId), outcomes },
      previous,
    )
  }
  return {
    rows,
    leftOut,
    toggle,
    hasChoices: choices.size > 0,
    run,
    publishable,
    retryable,
    untried,
    publish,
    recheck,
    checking: reviews.isFetching,
  }
}
