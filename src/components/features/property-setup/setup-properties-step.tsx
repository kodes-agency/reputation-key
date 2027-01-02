import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { RegionError } from '#/components/ui/region-error'
import { Skeleton } from '#/components/ui/skeleton'
import {
  aiKeys,
  dashboardKeys,
  inboxKeys,
  portalKeys,
  propertyKeys,
  reviewKeys,
  createKeys,
} from '#/shared/queries/query-keys'
import type {
  PropertySetupFns,
  SetupImportedProperty,
  SetupMember,
} from './property-setup-contract'
import type { MerchantAiNoticeDto } from '#/contexts/identity/consent/merchant-ai-notice.contracts'
import {
  failedSetupTasks,
  mergeSetupResults,
  runSetupPlan,
  type SetupTaskResult,
  type SetupWriteFns,
} from './run-setup-plan'
import {
  buildSetupPlan,
  answersForTask,
  type SetupFocus,
  initialSetupAnswers,
  type SetupAnswers,
  type SetupPropertyFacts,
} from './setup-plan'
import { SetupQuestionnaire, setupQuestionCount } from './setup-questionnaire'
import { SetupResults } from './setup-results'
import { SetupReview } from './setup-review'
import { useReportAsking, type OnAskingChange } from './use-report-asking'
import { useSetupFacts, type SetupFactsState } from './use-setup-facts'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'

type Props = Readonly<{
  properties: readonly SetupImportedProperty[]
  fns: PropertySetupFns
  viewerUserId: string
  /**
   * What follows once the answers are saved, or when there is nothing to ask:
   * the Google rating goal of a single-Property import (decision 9).
   */
  then?: ReactNode
  /** A question or the review is open: its button is the page's main one. */
  onAskingChange?: OnAskingChange
}>

function writeFnsFrom(
  fns: PropertySetupFns,
  facts: readonly SetupPropertyFacts[],
  focus?: SetupFocus,
): SetupWriteFns {
  return {
    enableAi: (input) =>
      fns.enableMerchantAiForProperties({
        data: focus === 'ai' ? { ...input, requireUndecided: true } : input,
      }),
    deferAi: ({ propertyId }) => fns.deferMerchantAiDecision({ data: { propertyId } }),
    setDisplayName: ({ propertyId, displayName }) =>
      fns.savePropertyPublicDisplayName({ data: { propertyId, displayName } }),
    setInboxHistory: ({ propertyId, inboxHistory }) =>
      fns.updateProperty({ data: { propertyId, inboxHistory } }),
    setLanguage: ({ propertyId, language }) =>
      fns.updateProperty({
        data: {
          propertyId,
          defaultReplyLanguage: language,
          ...(focus === 'style' ? { requireUnsetReplyLanguage: true as const } : {}),
        },
      }),
    setManagers: async ({ propertyId, managerIds }) => {
      // Compare against the revision the manager actually reviewed, including on retry.
      let expectedRevision = facts.find(
        (p) => p.propertyId === propertyId,
      )?.managerRevision
      if (expectedRevision === undefined) {
        const state = await fns.listPropertyResponsibleManagers({ data: { propertyId } })
        // Keep assignments made during import.
        if (state.assignments.length > 0) return
        expectedRevision = state.revision
      }
      await fns.updatePropertyResponsibleManagers({
        data: {
          propertyId,
          managerUserIds: [...managerIds].sort(),
          expectedRevision,
        },
      })
    },
    setReplyVoice: ({ propertyId, scope, expectedVersion, voice }) =>
      fns.saveReplyVoice({
        data: {
          propertyId,
          scope,
          set: {
            useFirstName: voice.useFirstName,
            ...(voice.greeting
              ? { greetingStyle: { positive: voice.greeting, negative: voice.greeting } }
              : {}),
            ...(voice.signerName.trim() ? { signerName: voice.signerName.trim() } : {}),
            ...(voice.signerTitle.trim()
              ? { signerTitle: voice.signerTitle.trim() }
              : {}),
            ...(voice.contact.trim() ? { contact: voice.contact.trim() } : {}),
            emojiMode: voice.emojiMode,
          },
          reset: [],
          expectedVersion,
        },
      }),
  }
}

function SetupFlow({
  focus,
  facts,
  members,
  notice,
  fns,
  viewerUserId,
  then,
  onAskingChange,
}: Readonly<{
  facts: readonly SetupPropertyFacts[]
  members: ReadonlyMap<string, SetupMember>
  focus?: SetupFocus | undefined
  notice: MerchantAiNoticeDto | null
  fns: PropertySetupFns
  viewerUserId: string
  then: ReactNode
  onAskingChange: OnAskingChange | undefined
}>) {
  const { identityKeys } = createKeys(useTenantScope())
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<'questions' | 'review' | 'results'>('questions')
  useReportAsking(phase !== 'results', onAskingChange)
  const [answers, setAnswers] = useState<SetupAnswers>(() =>
    initialSetupAnswers(facts, viewerUserId),
  )
  const [acknowledged, setAcknowledged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [results, setResults] = useState<readonly SetupTaskResult[]>([])
  // One ceremony key for this setup: a retry replays a ceremony that committed.
  const [aiIdempotencyKey] = useState(() => crypto.randomUUID())
  const plan = useMemo(
    () => buildSetupPlan(facts, answersForTask(answers, focus)),
    [facts, answers, focus],
  )
  const writeFns = useMemo(() => writeFnsFrom(fns, facts, focus), [fns, facts, focus])

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: propertyKeys.all }),
      queryClient.invalidateQueries({ queryKey: inboxKeys.details() }),
      // Where an Inbox starts decides what every list and number of it holds.
      ...[
        inboxKeys.lists(),
        inboxKeys.counts(),
        inboxKeys.lastVisitCount(),
        dashboardKeys.all,
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      queryClient.invalidateQueries({ queryKey: identityKeys.merchantAiOverview() }),
      ...facts.flatMap((property) => [
        queryClient.invalidateQueries({
          queryKey: identityKeys.merchantAiAuthorization(property.propertyId),
        }),
        queryClient.invalidateQueries({
          queryKey: aiKeys.reviewAnalysisProgress(property.propertyId),
        }),
        queryClient.invalidateQueries({
          queryKey: portalKeys.propertyExperience(property.propertyId),
        }),
        queryClient.invalidateQueries({
          queryKey: reviewKeys.replyLibrary(property.propertyId),
        }),
      ]),
    ])
  }

  const save = async (retryOnly: readonly SetupTaskResult[] | null) => {
    setSaving(true)
    try {
      const failed = new Set(retryOnly?.map((task) => `${task.propertyId}:${task.kind}`))
      const next = await runSetupPlan(plan, writeFns, {
        acknowledgement:
          acknowledged && notice
            ? { noticeVersion: notice.version, noticeDigest: notice.digest }
            : null,
        aiIdempotencyKey,
        include: retryOnly
          ? (propertyId, kind) => failed.has(`${propertyId}:${kind}`)
          : undefined,
      })
      setResults((previous) => (retryOnly ? mergeSetupResults(previous, next) : next))
      setPhase('results')
      await refresh()
    } finally {
      setSaving(false)
    }
  }

  if (phase === 'results') {
    return (
      <>
        <SetupResults
          plan={plan}
          results={results}
          retrying={saving}
          onRetry={() => void save(failedSetupTasks(results))}
          getReviewAnalysisProgress={fns.getReviewAnalysisProgress}
        />
        {then}
      </>
    )
  }
  if (phase === 'review') {
    return (
      <SetupReview
        focus={focus}
        plan={plan}
        facts={facts}
        members={members}
        notice={notice}
        acknowledged={acknowledged}
        onAcknowledgedChange={setAcknowledged}
        saving={saving}
        onBack={() => setPhase('questions')}
        onSave={() => void save(null)}
      />
    )
  }
  return (
    <SetupQuestionnaire
      focus={focus}
      facts={facts}
      members={members}
      notice={notice}
      answers={answers}
      onAnswersChange={(next) => {
        setAnswers(next)
        // Consent covers exactly what was reviewed; a changed answer asks again.
        setAcknowledged(false)
      }}
      onReview={() => setPhase('review')}
    />
  )
}

/**
 * The questions are asked about the facts as they were when the step opened.
 * Saving refreshes every cache, and the answers would otherwise disappear
 * under the merchant as the refreshed facts report those steps complete.
 */
export function SetupStepBody({
  focus,
  ready,
  fns,
  viewerUserId,
  then,
  onAskingChange,
}: Readonly<{
  focus?: SetupFocus
  ready: Extract<SetupFactsState, { status: 'ready' }>
  fns: PropertySetupFns
  viewerUserId: string
  then: ReactNode
  onAskingChange?: OnAskingChange
}>) {
  const [snapshot] = useState(ready)
  if (setupQuestionCount(snapshot.facts, focus) === 0) {
    if (focus) return then
    return (
      <>
        <NothingLeftToAsk />
        {then}
      </>
    )
  }
  return (
    <SetupFlow
      focus={focus}
      facts={snapshot.facts}
      members={snapshot.members}
      notice={snapshot.notice}
      fns={fns}
      viewerUserId={viewerUserId}
      then={then}
      onAskingChange={onAskingChange}
    />
  )
}

function NothingLeftToAsk() {
  return (
    <Alert variant="info">
      <AlertTitle>Nothing left to ask</AlertTitle>
      <AlertDescription>
        You’ve answered the questions for this import. Check Setup &amp; guides for any
        remaining steps.
      </AlertDescription>
    </Alert>
  )
}

function ImportedPropertyLinks({ properties }: Pick<Props, 'properties'>) {
  const multiple = properties.length > 1
  const links = (
    <ul className="divide-y">
      {properties.map(({ propertyId, propertyName }) => (
        <li
          key={propertyId}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
        >
          {multiple && (
            <span className="min-w-0 flex-auto font-medium wrap-anywhere">
              {propertyName}
            </span>
          )}
          <TouchInlineLink
            to="/properties/$propertyId/reviews"
            params={{ propertyId }}
            search={{ queue: 'reply' }}
            aria-label={`Open Inbox for ${propertyName}`}
            underline="always"
          >
            Open Inbox
          </TouchInlineLink>
          <TouchInlineLink
            to="/properties/$propertyId/setup"
            params={{ propertyId }}
            aria-label={`Setup & guides for ${propertyName}`}
            underline="always"
          >
            Setup &amp; guides
          </TouchInlineLink>
        </li>
      ))}
    </ul>
  )
  if (!multiple) return links
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer font-medium max-md:min-h-(--control-touch) max-md:py-3">
        Open Inbox or setup by property
      </summary>
      {links}
    </details>
  )
}

/**
 * The wizard's last step (decisions 2, 3, 8): the public display name, where the
 * Inbox starts, then the questions of decision 2, each answered once for every
 * property the import produced, then one review and one save.
 */
export function SetupPropertiesStep({
  properties,
  fns,
  viewerUserId,
  then,
  onAskingChange,
}: Props) {
  const state = useSetupFacts(properties, fns)

  return (
    <section
      aria-labelledby="setup-properties-title"
      className="flex flex-col gap-4 border-t pt-6"
    >
      <div>
        <h2 id="setup-properties-title" className="text-xl font-semibold tracking-tight">
          Set up properties
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Start in the Inbox. You can finish setup for each property later.
        </p>
        <ImportedPropertyLinks properties={properties} />
      </div>
      {state.status === 'loading' ? (
        <div
          aria-label="Loading setup questions"
          className="flex flex-col gap-3 rounded-xl border p-6"
        >
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : state.status === 'error' ? (
        <RegionError
          message="The setup questions couldn’t be loaded."
          description="You can also answer them later: review alerts on the Team page, everything else in each property’s settings."
          onRetry={state.retry}
          retrying={state.retrying}
        />
      ) : (
        <SetupStepBody
          key={properties.map(({ propertyId }) => propertyId).join(':')}
          ready={state}
          fns={fns}
          viewerUserId={viewerUserId}
          then={then}
          onAskingChange={onAskingChange}
        />
      )}
    </section>
  )
}
