import { offersPropertySearch, searchMatcher } from '#/components/ui/property-search'
import { RegionError } from '#/components/ui/region-error'
import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  Bell,
  ChevronRight,
  Link2,
  MessageCircle,
  PenLine,
  QrCode,
  Sparkles,
  Target,
  Users,
} from 'lucide-react'
import { Button } from '#/components/ui/button'
import { RowButton } from '#/components/ui/button-layouts'
import { Checkbox } from '#/components/ui/checkbox'
import { Label } from '#/components/ui/label'
import { SearchField } from '#/components/ui/search-field'
import { ClearFiltersButton } from '#/components/ui/clear-filters-button'
import { PropertyPickerList } from '#/components/forms/property-picker'
import { SectionTitle } from '#/components/ui/section-title'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import type {
  PropertySetupStep,
  PropertySetupStepKey,
} from '#/contexts/reporting/public-api'
import { EverydayGuides, PropertySetupRows } from './setup-guides'

export type SetupLocation = Readonly<{
  id: string
  name: string
  progress?: string | undefined
}>
const paths = {
  portal: [
    'Set up a portal',
    'Add a page for another place, such as a table or a second desk.',
    QrCode,
  ],
  reply: [
    'Answer a review',
    'Find a review that needs a reply and check your draft.',
    MessageCircle,
  ],
  goal: [
    'Set a goal',
    'Track a Google rating or monthly results from your portals.',
    Target,
  ],
  ai: [
    'Choose AI features',
    'Choose what AI can help with, or keep working manually.',
    Sparkles,
  ],
  style: [
    'Set the reply voice',
    'Try a greeting, choose a language and preview your signature.',
    PenLine,
  ],
  team: [
    'Set up your team',
    'Choose who needs workspace access or a personal code.',
    Users,
  ],
  alerts: [
    'Choose who gets review alerts',
    'Send new review alerts to the right managers.',
    Bell,
  ],
  google: [
    'Check Google connection',
    'Check the listing and resolve any problems with review sync.',
    Link2,
  ],
} as const
export type SetupPath = keyof typeof paths

export function pathName(path: SetupPath) {
  return paths[path][0]
}

/** The setup step a guided task finishes; the other tasks have none. */
const stepOfTask: Partial<Record<SetupPath, PropertySetupStepKey>> = {
  google: 'google_linked',
  ai: 'ai_decision',
  alerts: 'responsible_manager',
  style: 'reply_voice',
  goal: 'rating_goal',
  portal: 'portal_published',
}

/** The guided tasks to list beside a property's steps, so that none stands twice. */
export function tasksBesideSteps(
  available: readonly SetupPath[],
  steps: readonly PropertySetupStep[],
): readonly SetupPath[] {
  return available.filter((task) => {
    const step = steps.find(({ key }) => key === stepOfTask[task])
    if (!step) return true
    // After the first portal, another one is new work.
    if (task === 'portal') return step.status === 'complete'
    // A step put off with "Not now" has no link of its own: the task is the way back.
    return (task === 'ai' || task === 'goal') && step.status === 'deferred'
  })
}

/**
 * The guided task an open step starts with. The other steps open their own page:
 * their task would only stand in front of it, ask for something else or, for AI
 * that was turned off or needs a renewed agreement, have no question left.
 */
export function guidedTaskOf(stepKey: PropertySetupStepKey): SetupPath | null {
  if (stepKey === 'portal_published') return 'portal'
  return stepKey === 'responsible_manager' ? 'alerts' : null
}

export function setupProgress({
  completedCount,
  stepCount,
}: Readonly<{ completedCount: number; stepCount: number }>) {
  return completedCount === stepCount
    ? 'All set up'
    : `${completedCount} of ${stepCount} done`
}

export function SetupTasks({
  available,
  hero,
  start,
}: Readonly<{
  available: readonly SetupPath[]
  /** The portal as a large card above the rows, where no step asks for one. */
  hero: boolean
  start: (task: SetupPath) => void
}>) {
  return (
    <div className="space-y-4">
      {hero && available.includes('portal') && (
        <section
          aria-labelledby="create-portal-guide"
          className="space-y-4 rounded-xl bg-primary p-6 text-primary-foreground sm:p-8"
        >
          <p className="text-sm font-medium">Customer feedback</p>
          <h2
            id="create-portal-guide"
            className="max-w-sm text-2xl font-semibold tracking-tight text-balance"
          >
            Give customers a page to rate their visit
          </h2>
          <p className="max-w-md text-sm leading-relaxed">
            Choose where customers will scan the code, design the page and check it on a
            phone before publishing.
          </p>
          <Button variant="secondary" onClick={() => start('portal')}>
            Set up a portal <ArrowRight aria-hidden="true" />
          </Button>
        </section>
      )}
      <ul className="divide-y">
        {available.map((task) => {
          if (hero && task === 'portal') return null
          const [title, description, Icon] = paths[task]
          return (
            <li key={task}>
              <RowButton variant="ghost" onClick={() => start(task)}>
                <span className="flex min-w-0 items-start gap-4 py-1">
                  <Icon
                    aria-hidden="true"
                    className="mt-1 size-5 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 space-y-1">
                    <span className="block text-base font-semibold">{title}</span>
                    <span className="block font-normal text-muted-foreground">
                      {description}
                    </span>
                  </span>
                </span>
                <ChevronRight aria-hidden="true" />
              </RowButton>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function useFilteredLocations(locations: readonly SetupLocation[]) {
  const [query, setQuery] = useState('')
  const searchable = offersPropertySearch(locations.length)
  const filter = searchable && (
    <SearchField label="Find a property" value={query} onValueChange={setQuery} />
  )
  const matches = searchMatcher(query)
  const visible =
    searchable && query.trim() ? locations.filter((p) => matches(p.name)) : locations
  return {
    filter,
    visible,
    clear: query.trim() && searchable && (
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground" role="status">
          {visible.length} of {locations.length}
        </span>
        <ClearFiltersButton
          filters={false}
          searching
          variant={visible.length ? 'ghost' : 'outline'}
          onClear={() => setQuery('')}
        />
      </div>
    ),
  }
}

export function SetupPicker({
  locations,
  many,
  limit,
  onChoose,
}: Readonly<{
  locations: readonly SetupLocation[]
  many: boolean
  limit?: number
  onChoose: (ids: string[]) => void
}>) {
  const [ids, setIds] = useState<string[]>([])
  const { filter, visible, clear } = useFilteredLocations(locations)
  if (!many)
    return (
      <PropertyPickerList
        standalone
        groups={[locations.map((p) => ({ value: p.id, label: p.name }))]}
        activeValue={null}
        heading="Which property?"
        onSelect={(id) => onChoose([id])}
      />
    )
  const selected = ids.filter((id) => locations.some((p) => p.id === id))
  return (
    <section className="space-y-4" aria-labelledby="which-property">
      <SectionTitle id="which-property">Which properties?</SectionTitle>
      <p className="text-sm text-muted-foreground">
        Choose{' '}
        {limit && locations.length > limit
          ? `up to ${limit} properties`
          : 'one or more properties'}
        . You’ll review the changes before saving.
      </p>
      {filter}
      {clear}
      {!visible.length && <p role="status">No matching properties.</p>}
      <ul className="divide-y border-y">
        {visible.map((p) => (
          <li key={p.id}>
            <Label>
              <span className="flex min-h-(--control-touch) w-full cursor-pointer items-center gap-4 py-4 pl-3 leading-snug">
                <Checkbox
                  disabled={!!limit && selected.length >= limit && !ids.includes(p.id)}
                  checked={ids.includes(p.id)}
                  onCheckedChange={(checked) =>
                    setIds((prev) =>
                      checked === true
                        ? [...prev, p.id]
                        : prev.filter((id) => id !== p.id),
                    )
                  }
                />
                <span className="min-w-0 wrap-anywhere">{p.name}</span>
              </span>
            </Label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span role="status" className="text-sm text-muted-foreground">
          {selected.length} selected
        </span>
        <Button disabled={!selected.length} onClick={() => onChoose(selected)}>
          Continue <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </section>
  )
}

export function WorkspaceGuides({
  locations,
  importAllowed,
  children,
}: Readonly<{
  locations: readonly SetupLocation[]
  importAllowed: boolean
  children: ReactNode
}>) {
  const { filter, visible, clear } = useFilteredLocations(locations)
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title="Set up your properties"
        description={
          locations.length
            ? 'Start with a task or pick up where you left off at a property.'
            : 'Connect a property to start setup.'
        }
        actions={
          importAllowed && (
            <Button asChild variant={locations.length ? 'outline' : 'default'}>
              <Link to="/properties/import-google">
                {locations.length ? 'Connect more properties' : 'Connect a property'}
              </Link>
            </Button>
          )
        }
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0">{children}</div>
        <div className="min-w-0 space-y-7">
          {!!locations.length && (
            <section aria-labelledby="by-property" className="space-y-3">
              <SectionTitle id="by-property">By property</SectionTitle>
              {filter}
              {clear}
              {!visible.length && <p role="status">No matching properties.</p>}
              <PropertySetupRows properties={visible} />
            </section>
          )}
          <EverydayGuides />
        </div>
      </div>
    </PageShell>
  )
}

export function SetupReadError({
  goals,
  onRetry,
  retrying,
}: Readonly<{ goals?: boolean; onRetry: () => void; retrying: boolean }>) {
  return (
    <RegionError
      message={
        goals ? 'We couldn’t load your goals.' : 'We couldn’t load these settings.'
      }
      onRetry={onRetry}
      retrying={retrying}
    />
  )
}
