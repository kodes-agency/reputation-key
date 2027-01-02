import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Building2,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Clock,
  Users,
} from 'lucide-react'
import { SectionTitle } from '#/components/ui/section-title'
import { Button } from '#/components/ui/button'
import { RowButton } from '#/components/ui/button-layouts'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import type {
  PropertySetupStep,
  PropertySetupStepKey,
} from '#/contexts/reporting/public-api'

const why: Record<PropertySetupStepKey, string> = {
  google_linked:
    'Connect the listing customers see on Google. Check its address before linking.',
  reviews_synced: 'New reviews will appear in the Inbox when the first sync finishes.',
  reply_language: 'Choose the language your team normally uses for replies.',
  ai_decision:
    'Review the features and choose which ones to allow. You can still reply manually.',
  responsible_manager:
    'Choose who receives review alerts. This leaves team access unchanged.',
  reply_voice: 'Choose the greeting, signature and contact details for replies.',
  portal_published:
    'Choose a layout, check it on a phone and publish when you’re ready. Then print the QR code.',
  rating_goal: 'See how many new reviews it would take to reach your target.',
}

export type GuideTask = PropertySetupStep & { label: string; action: ReactNode }
type OtherProperty = { id: string; name: string; progress?: string | undefined }

const savedStep: Record<PropertySetupStepKey, string> = {
  google_linked: 'Google Business Profile',
  reviews_synced: 'First review sync',
  reply_language: 'Reply language',
  ai_decision: 'AI decision',
  responsible_manager: 'Review alerts',
  reply_voice: 'Reply voice',
  portal_published: 'Portal publication',
  rating_goal: 'Google rating goal',
}

function stepDescription(task: GuideTask) {
  if (task.googleIssue === 'paused') return 'Review sync is paused for this property.'
  if (task.googleIssue)
    return 'An account admin can check the Google account linked to this property.'
  return why[task.key]
}

function stepStatus(task: GuideTask) {
  if (task.googleIssue === 'paused') return 'Paused'
  if (task.status === 'waiting') return 'In progress'
  if (task.key === 'reviews_synced') return 'Waiting for Google access'
  if (task.status === 'needs_admin') return 'Needs an admin'
  return 'Unavailable'
}

const guides = [
  [
    'Working through the Inbox',
    'Start with overdue reviews. Open an item to see its history, check who owns it and assign a teammate if it needs follow-up. Read the full reply before publishing it to Google.',
  ],
  [
    'Reading Customer voice',
    'Start with the dates and the number of comments assessed. Open a finding to read the reviews behind it. Treat serious reports as claims to check with your team.',
  ],
  [
    'Private feedback',
    'Open Private feedback in the Inbox. Follow up privately, leave a note for the team and close the item when you’re done. Each portal has its own recipients.',
  ],
] as const

function InboxRow({
  propertyId,
  reply,
}: Readonly<{ propertyId: string; reply: boolean }>) {
  return (
    <section className="flex flex-wrap items-center gap-3">
      <div className="min-w-40 flex-1 space-y-1">
        <SectionTitle>{reply ? 'Answer a review' : 'Reviews Inbox'}</SectionTitle>
        <p className="text-sm text-muted-foreground">
          {reply
            ? 'Write a reply manually in Needs reply. Check your draft before you submit it.'
            : 'See what needs attention at this property.'}
        </p>
      </div>
      <Button asChild variant="outline">
        <Link
          to="/properties/$propertyId/reviews"
          params={{ propertyId }}
          search={reply ? { queue: 'reply' } : {}}
        >
          Open Inbox
        </Link>
      </Button>
    </section>
  )
}

function OpenSteps({ tasks }: Readonly<{ tasks: readonly GuideTask[] }>) {
  return (
    <section aria-labelledby="setup-remaining">
      <SectionTitle id="setup-remaining">Left to do</SectionTitle>
      <ul className="divide-y">
        {tasks.map((task) => {
          const Icon =
            task.status === 'waiting'
              ? Clock
              : task.status === 'needs_admin'
                ? Users
                : CircleDashed
          return (
            <li key={task.key} className="flex flex-wrap items-center gap-3 py-4">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-40 flex-1 space-y-1">
                {/* As large as the optional tasks below: these come first. */}
                <SectionTitle level={3} scale={2}>
                  {task.label}
                </SectionTitle>
                <p className="text-sm text-muted-foreground">{stepDescription(task)}</p>
              </div>
              {task.action ?? (
                <span className="text-sm text-muted-foreground">{stepStatus(task)}</span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function ClosedSteps({
  tasks,
  total,
}: Readonly<{ tasks: readonly GuideTask[]; total: number }>) {
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-semibold max-md:min-h-(--control-touch) max-md:py-3">
        {`Done · ${tasks.length} of ${total}`}
      </summary>
      <ul className="mt-2 divide-y">
        {tasks.map((task) => (
          <li key={task.key} className="flex items-center gap-3 py-3 text-sm">
            {task.status === 'deferred' ? (
              <Clock className="size-4" aria-hidden="true" />
            ) : (
              <CircleCheck className="size-4 text-positive" aria-hidden="true" />
            )}
            <span className="flex-1">{savedStep[task.key]}</span>
            {task.status === 'deferred' ? 'Deferred' : 'Done'}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Each property with how far its setup is; `children` is a further row below them. */
export function PropertySetupRows({
  properties,
  children,
}: Readonly<{ properties: readonly OtherProperty[]; children?: ReactNode }>) {
  return (
    <ul className="divide-y">
      {properties.map((p) => (
        <li key={p.id}>
          <RowButton variant="ghost" asChild>
            <Link to="/properties/$propertyId/setup" params={{ propertyId: p.id }}>
              <span className="flex min-w-0 items-center gap-3">
                <Building2 aria-hidden="true" />
                <span className="min-w-0 wrap-anywhere">
                  {p.name}
                  <span className="block font-normal text-muted-foreground">
                    {p.progress}
                  </span>
                </span>
              </span>
              <ChevronRight aria-hidden="true" />
            </Link>
          </RowButton>
        </li>
      ))}
      {children}
    </ul>
  )
}

export function SetupGuides({
  propertyId,
  name,
  inbox,
  invitation,
  children,
  tasks,
  others,
  activeCount,
}: Readonly<{
  propertyId: string
  name: string
  inbox: 'reply' | 'read' | null
  invitation: 'team' | 'staff' | null
  children: ReactNode
  tasks: readonly GuideTask[]
  others: readonly OtherProperty[]
  /** The properties `/setup` lists, this one included when it is active. */
  activeCount: number
}>) {
  const closed = tasks.filter((t) => t.status === 'complete' || t.status === 'deferred')
  const remaining = tasks.filter(
    (t) => t.status !== 'complete' && t.status !== 'deferred',
  )
  const deferred = closed.filter((task) => task.status === 'deferred').length
  const finished = remaining.length === 0
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={`Set up ${name}`}
        meta={[
          `${closed.length} of ${tasks.length} steps`,
          deferred ? `${deferred} deferred` : null,
        ]}
        description={
          finished
            ? undefined
            : 'You can stop and come back to this property at any time.'
        }
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName: name },
          'Setup & guides',
        )}
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          {inbox && <InboxRow propertyId={propertyId} reply={inbox === 'reply'} />}
          {finished ? (
            <section className="flex flex-wrap items-center justify-between gap-3">
              <SectionTitle>All set up</SectionTitle>
              <Button asChild variant="outline">
                <Link to="/properties/$propertyId" params={{ propertyId }}>
                  Open Overview
                </Link>
              </Button>
            </section>
          ) : (
            <OpenSteps tasks={remaining} />
          )}
          {children && (
            <section aria-labelledby="setup-more">
              <SectionTitle id="setup-more">More you can do</SectionTitle>
              {children}
            </section>
          )}
          {invitation && (
            <Button asChild variant="outline">
              <Link to="/properties/$propertyId/people" params={{ propertyId }}>
                {invitation === 'team' ? 'Invite teammates' : 'Invite staff'}
              </Link>
            </Button>
          )}
          {closed.length > 0 && <ClosedSteps tasks={closed} total={tasks.length} />}
        </div>
        <div className="min-w-0 space-y-7">
          {others.length > 0 && (
            <section aria-labelledby="setup-other">
              <SectionTitle id="setup-other">Other properties</SectionTitle>
              <PropertySetupRows properties={others.slice(0, 4)}>
                {activeCount > 1 && (
                  <li>
                    <RowButton variant="ghost" asChild>
                      <Link to="/setup">
                        {`All ${activeCount} properties`}
                        <ChevronRight aria-hidden="true" />
                      </Link>
                    </RowButton>
                  </li>
                )}
              </PropertySetupRows>
            </section>
          )}
          <EverydayGuides />
        </div>
      </div>
    </PageShell>
  )
}

export function EverydayGuides() {
  return (
    <section aria-labelledby="setup-guides">
      <SectionTitle id="setup-guides">Guides</SectionTitle>
      <p className="mt-1 mb-2 text-sm text-muted-foreground">
        Short reads for everyday work.
      </p>
      <div className="divide-y">
        {guides.map(([title, text]) => (
          <details key={title} className="py-4 text-sm">
            <summary className="cursor-pointer max-md:min-h-(--control-touch) max-md:py-3 font-medium">
              {title}
            </summary>
            <p className="mt-2 leading-relaxed text-muted-foreground">{text}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
