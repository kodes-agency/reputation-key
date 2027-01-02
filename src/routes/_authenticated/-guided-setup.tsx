import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { SectionTitle } from '#/components/ui/section-title'
import { BackButton } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import {
  SetupTasks,
  SetupReadError,
  SetupPicker,
  guidedTaskOf,
  pathName,
  tasksBesideSteps,
  type SetupPath,
  type SetupLocation,
} from '#/contexts/reporting/property-overview/ui/setup-paths'
import type {
  PropertySetupStep,
  PropertySetupStepKey,
} from '#/contexts/reporting/public-api'
import { RATING_GOAL_ARRIVAL_SEARCH } from '#/contexts/reporting/rating-goals/ui/rating-goal-arrival-search'
import { SetupStepBody } from '#/components/features/property-setup/setup-properties-step'
import { useSetupFacts } from '#/components/features/property-setup/use-setup-facts'
import type { SetupFocus } from '#/components/features/property-setup/setup-plan'
import { propertySetupQuery } from '#/routes/-queries/route-queries'
import { importReplySetupFns } from './properties/import-google/-import-fns'

export function useSetupInvitation() {
  const { can } = usePermissions()
  const { has } = useCapabilities()
  if (can('member.list') && can('invitation.create') && has('identity.invite'))
    return 'team'
  if (can('staff.read') && can('staff.invite') && has('staff.accounts')) return 'staff'
  return null
}

function usePaths(single: boolean) {
  const invitation = useSetupInvitation()
  const { can } = usePermissions()
  const { has } = useCapabilities()
  const paths: SetupPath[] = []
  if (
    can('portal.read') &&
    has('portal.read') &&
    can('portal.create') &&
    has('portal.write')
  )
    paths.push('portal')
  if (
    !single &&
    can('review.read') &&
    can('inbox.read') &&
    has('inbox.use') &&
    can('reply.manage') &&
    has('property.publish_reply')
  )
    paths.push('reply')
  if (can('goal.create') && has('goal.use')) paths.push('goal')
  if (can('ai.manage')) paths.push('ai')
  if (
    can('property.update') &&
    can('reply_library.manage') &&
    has('property.publish_reply')
  )
    paths.push('style')
  if (invitation) paths.push('team')
  if (can('member.list') && can('property.update')) paths.push('alerts')
  if (can('property.read')) paths.push('google')
  return paths
}

function TaskQuestions({
  locations,
  focus,
  viewerUserId,
  finish,
}: Readonly<{
  locations: readonly SetupLocation[]
  focus: SetupFocus
  viewerUserId: string
  finish: () => void
}>) {
  const properties = locations.map(({ id, name }) => ({
    propertyId: id,
    propertyName: name,
  }))
  const state = useSetupFacts(properties, importReplySetupFns, focus)
  if (state.status === 'loading') return <p role="status">Checking current settings…</p>
  if (state.status === 'error')
    return <SetupReadError onRetry={state.retry} retrying={state.retrying} />
  if (state.facts.length !== locations.length)
    return (
      <p role="alert">A property is no longer available. Go back and choose again.</p>
    )
  const unbound = new Set(
    state.facts.filter((p) => p.aiNeedsGoogle).map((p) => p.propertyId),
  )
  const destination =
    focus === 'ai'
      ? '/properties/$propertyId/settings/ai'
      : focus === 'alerts'
        ? '/properties/$propertyId/people'
        : '/properties/$propertyId/settings/replies'
  return (
    <div className="space-y-5">
      {unbound.size > 0 ? (
        <p className="text-sm text-muted-foreground">
          Connect Google before choosing AI features for{' '}
          {locations
            .filter((p) => unbound.has(p.id))
            .map((p) => p.name)
            .join(', ')}
          .
        </p>
      ) : null}
      <SetupStepBody
        ready={state}
        focus={focus}
        fns={importReplySetupFns}
        viewerUserId={viewerUserId}
        then={
          <section className="space-y-3">
            <SectionTitle>
              {focus === 'alerts' ? 'Manage your team' : 'Manage existing settings'}
            </SectionTitle>
            <p className="text-sm text-muted-foreground">
              {focus === 'alerts'
                ? 'Use Team to change existing recipients or invite a manager.'
                : 'You can change saved choices for each property in its settings.'}
            </p>
            <ul className="divide-y">
              {locations.map((p) => (
                <li key={p.id} className="py-2">
                  <Button asChild variant="outline" wrap>
                    <Link
                      to={
                        unbound.has(p.id)
                          ? '/properties/$propertyId/settings/google'
                          : destination
                      }
                      params={{ propertyId: p.id }}
                    >
                      {unbound.has(p.id) ? 'Connect Google · ' : ''}
                      {p.name} <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
            <Button onClick={finish}>Done</Button>
          </section>
        }
      />
    </div>
  )
}

function GoalChoices({ propertyId }: { propertyId: string }) {
  const setup = useQuery(propertySetupQuery(propertyId))
  if (setup.isError)
    return (
      <SetupReadError
        goals
        onRetry={() => void setup.refetch()}
        retrying={setup.isFetching}
      />
    )
  if (!setup.data) return <p role="status">Checking goals…</p>
  const rating = setup.data.steps.find((step) => step.key === 'rating_goal')
  const portal = setup.data.steps.some(
    (step) => step.key === 'portal_published' && step.status === 'complete',
  )
  const start = rating && (rating.status === 'pending' || rating.status === 'deferred')
  return (
    <div className="divide-y border-y">
      <section className="space-y-3 py-5">
        <SectionTitle>Google rating goal</SectionTitle>
        <p className="text-muted-foreground">
          {rating
            ? 'Choose a target for your public rating and see how many new reviews it could take.'
            : 'Available once your linked Google listing has at least ten reviews.'}
        </p>
        <Button asChild variant="outline">
          <Link
            to="/properties/$propertyId/goals"
            params={{ propertyId }}
            search={start ? RATING_GOAL_ARRIVAL_SEARCH : {}}
          >
            {start ? 'Choose a rating' : 'View goals'}
          </Link>
        </Button>
      </section>
      <section className="space-y-3 py-5">
        <SectionTitle>Monthly portal goal</SectionTitle>
        <p className="text-muted-foreground">
          {portal
            ? 'Choose a portal or group and set a target for the month.'
            : 'Publish a portal first, then set a monthly target.'}
        </p>
        <Button asChild variant="outline">
          <Link
            to="/properties/$propertyId/goals/portals"
            params={{ propertyId }}
            search={portal ? { add: 'choose' } : {}}
          >
            {portal ? 'Choose portals' : 'View portal goals'}
          </Link>
        </Button>
      </section>
    </div>
  )
}

function StartTask({
  task,
  propertyId,
}: {
  task: Exclude<SetupPath, SetupFocus>
  propertyId: string
}) {
  const params = { propertyId }
  if (task === 'goal') return <GoalChoices propertyId={propertyId} />
  if (task === 'portal')
    return (
      <section className="space-y-5">
        <SectionTitle>Where will customers scan the code?</SectionTitle>
        <p>
          Start a new draft for a location such as reception or a table. Choose the
          languages customers can use and who receives their feedback.
        </p>
        <ol className="list-inside list-decimal space-y-3 text-muted-foreground">
          <li>Name the portal and choose its placement.</li>
          <li>Choose the look and the links customers see.</li>
          <li>Check the phone preview, then review and publish.</li>
        </ol>
        {/* The step is open beside a draft too, and nothing read here knows of one. */}
        <p>
          Already started a portal? Open it under View existing portals and publish it.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link
              to="/properties/$propertyId/portals"
              params={params}
              search={{ new: true, guided: true }}
            >
              Create a portal
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/properties/$propertyId/portals" params={params}>
              View existing portals
            </Link>
          </Button>
        </div>
      </section>
    )
  if (task === 'team')
    return (
      <section className="space-y-5">
        <SectionTitle>What access do they need?</SectionTitle>
        <p>
          Staff can share a personal code. Managers work in the Inbox for the properties
          you choose. Only an account admin can invite managers.
        </p>
        <Button asChild>
          <Link
            to="/properties/$propertyId/people"
            params={params}
            search={{ setup: 'invite' }}
          >
            Choose a role
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/properties/$propertyId/people" params={params}>
            Check existing invitations
          </Link>
        </Button>
      </section>
    )
  if (task === 'reply')
    return (
      <section className="space-y-4">
        <SectionTitle>Choose a review in Needs reply</SectionTitle>
        <p>
          Write your reply and preview the public wording. Submit it for approval when
          you’re ready. Publishing to Google needs confirmation.
        </p>
        <Button asChild>
          <Link
            to="/properties/$propertyId/reviews"
            params={params}
            search={{ queue: 'reply' }}
          >
            Open Inbox
          </Link>
        </Button>
      </section>
    )
  return (
    <section className="space-y-4">
      <SectionTitle>Check the Google listing</SectionTitle>
      <p>
        Check that the name and address match this property. If sync has stopped, an
        account admin can reconnect the Google account.
      </p>
      <Button asChild>
        <Link to="/properties/$propertyId/settings/google" params={params}>
          Check connection
        </Link>
      </Button>
    </section>
  )
}

type Selection = { task: SetupPath; ids: string[] }

/** A started task: which property it is for, where that is still open, then its questions. */
function OpenTask({
  selection,
  locations,
  viewerUserId,
  onSelect,
  onExit,
}: Readonly<{
  selection: Selection
  locations: readonly SetupLocation[]
  viewerUserId: string
  onSelect: (selection: Selection) => void
  onExit: () => void
}>) {
  const { task, ids } = selection
  const chosen = locations.filter((p) => ids.includes(p.id))
  const batch = task === 'style' || task === 'ai' || task === 'alerts'
  const first = chosen[0]
  return (
    <PageShell tier="narrow">
      <BackButton
        autoFocus
        key={task + ids.length}
        label="Back to setup"
        flush
        onClick={onExit}
      />
      <PageHeader
        title={pathName(task)}
        titleOnPhone
        description={
          chosen.length > 3
            ? `${chosen.length} properties selected`
            : chosen.map((p) => p.name).join(' · ') || undefined
        }
      />
      {ids.length !== chosen.length ? (
        <p role="alert">
          A selected property is no longer available. Go back and choose again.
        </p>
      ) : !first ? (
        <SetupPicker
          locations={locations}
          many={batch}
          limit={task === 'ai' ? 100 : undefined}
          onChoose={(next) => onSelect({ task, ids: next })}
        />
      ) : batch ? (
        <TaskQuestions
          locations={chosen}
          focus={task}
          viewerUserId={viewerUserId}
          finish={onExit}
        />
      ) : (
        <StartTask task={task} propertyId={first.id} />
      )}
    </PageShell>
  )
}

export function GuidedSetup({
  locations,
  current,
  steps,
  viewerUserId,
  children,
}: Readonly<{
  locations: readonly SetupLocation[]
  current?: boolean
  /** The property's own steps: a task one of them covers is not listed again. */
  steps?: readonly PropertySetupStep[]
  viewerUserId: string
  /** `start` opens the guided task of a step; null when there is none to open. */
  children: (
    tasks: ReactNode,
    start: (stepKey: PropertySetupStepKey) => (() => void) | null,
  ) => ReactNode
}>) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const available = usePaths(!!current)
  if (!selection || !available.includes(selection.task) || locations.length === 0) {
    const start = (task: SetupPath) =>
      setSelection({ task, ids: current ? locations.map((p) => p.id) : [] })
    const listed = steps ? tasksBesideSteps(available, steps) : available
    return children(
      locations.length > 0 && listed.length > 0 ? (
        <SetupTasks available={listed} hero={!current} start={start} />
      ) : null,
      (stepKey) => {
        const task = guidedTaskOf(stepKey)
        if (!task || !available.includes(task) || locations.length === 0) return null
        return () => start(task)
      },
    )
  }
  return (
    <OpenTask
      selection={selection}
      locations={locations}
      viewerUserId={viewerUserId}
      onSelect={setSelection}
      onExit={() => setSelection(null)}
    />
  )
}
