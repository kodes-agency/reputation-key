import { Link } from '@tanstack/react-router'
import { ArrowRight, Loader2 } from 'lucide-react'
import type { PropertySetup, PropertySetupStep } from '#/contexts/reporting/public-api'
import { cn } from '#/shared/class-names/utils'
import {
  PropertySetupNotNowStep,
  type RatingGoalNotNow,
} from './property-setup-not-now-step'
import {
  completedPropertySetupStepCount,
  openPropertySetupSteps,
  propertySetupStepLabel,
  propertySetupStepSearch,
  propertySetupStepTarget,
} from './property-setup-steps'

type Props = Readonly<{
  propertyId: string
  setup: PropertySetup | undefined
  /** Offered beside the Google rating goal step; without it the step is a link alone. */
  ratingGoalNotNow?: RatingGoalNotNow
  compact?: boolean
  className?: string
}>

export type { RatingGoalNotNow }

function StepLink({
  propertyId,
  step,
}: Readonly<{ propertyId: string; step: PropertySetupStep }>) {
  const label = propertySetupStepLabel(step)
  const chip =
    'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors max-md:min-h-(--control-touch)'
  if (step.status === 'waiting') {
    return (
      <span className={cn(chip, 'border-dashed text-muted-foreground')}>
        {step.googleIssue !== 'paused' && (
          <Loader2
            className="size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        {label}
      </span>
    )
  }
  const target = propertySetupStepTarget(step)
  if (step.status === 'needs_admin' || target === null) {
    return <span className={cn(chip, 'text-muted-foreground')}>{label}</span>
  }
  return (
    <Link
      to={target}
      params={{ propertyId }}
      search={propertySetupStepSearch(step)}
      className={cn(
        chip,
        'bg-background font-medium hover:border-primary/40 hover:bg-primary/5 focus-ring',
      )}
    >
      {label}
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Link>
  )
}

/**
 * What is left to set this property up, as one row of links. It disappears
 * once nothing is left for the viewer to do; a deferred AI decision, and a
 * Google rating goal the manager said "Not now" to, count as decided, so they
 * never nag.
 */
export function PropertySetupStrip({
  propertyId,
  setup,
  ratingGoalNotNow,
  compact = false,
  className,
}: Props) {
  if (!setup) return null
  const open = openPropertySetupSteps(setup)
  if (open.length === 0) return null
  const done = completedPropertySetupStepCount(setup)

  const choices = (
    <ul className="mt-3 flex flex-wrap gap-2">
      {open.map((step) => (
        <li key={step.key}>
          {step.key === 'rating_goal' && ratingGoalNotNow ? (
            <PropertySetupNotNowStep
              step={step}
              notNow={ratingGoalNotNow}
              link={<StepLink propertyId={propertyId} step={step} />}
            />
          ) : (
            <StepLink propertyId={propertyId} step={step} />
          )}
        </li>
      ))}
    </ul>
  )
  if (compact)
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer font-medium max-md:min-h-(--control-touch) max-md:py-3">
            Finish setup · {done} of {setup.steps.length} done
          </summary>
          {choices}
        </details>
        <Link
          to="/properties/$propertyId/setup"
          params={{ propertyId }}
          className="focus-ring text-primary hover:underline max-md:inline-flex max-md:min-h-(--control-touch) max-md:items-center"
        >
          Setup &amp; guides
        </Link>
      </div>
    )
  return (
    <section
      aria-labelledby={`property-setup-${propertyId}`}
      className={cn(
        'rounded-lg border border-primary/20 bg-primary/[0.03] p-4 dark:bg-primary/[0.06]',
        className,
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`property-setup-${propertyId}`} className="text-sm font-semibold">
          Finish setting up this property
        </h2>
        <p className="text-xs tabular-nums text-muted-foreground">
          {done} of {setup.steps.length} done
        </p>
      </div>
      {choices}
    </section>
  )
}
