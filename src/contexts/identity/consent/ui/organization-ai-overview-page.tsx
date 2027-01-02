import { MerchantAiNoticeUpdateLine } from '#/contexts/identity/consent/ui/merchant-ai-notice-update-line'
import type { MerchantAiNoticeUpdate } from '#/shared/merchant-ai-notice/merchant-ai-notice-announcements'
import { Link } from '@tanstack/react-router'
import { BrainCircuit, Building2, ChevronRight } from 'lucide-react'
import { formatMonthYear } from '#/shared/format/format'
import { RegionError } from '#/components/ui/region-error'
import { EmptyState } from '#/components/ui/empty-state'
import { StatusBadge } from '#/components/ui/status-badge'
import type { MerchantAiOverview } from '#/contexts/identity/public-api'
import type {
  AiOrganizationMonthSpend,
  ReviewAnalysisProgress,
} from '#/contexts/ai/public-api'
import { cn } from '#/shared/class-names/utils'
import {
  Metric,
  MetricStrip,
  MetricValue,
  METRIC_TILE_FIGURE_CLASS,
} from '#/components/ui/metric-strip'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import {
  AI_OVERVIEW_STATUS,
  aiCapabilityLabel,
  aiPauseReason,
  aiOverviewStatus,
  analysisSummary,
  formatMicros,
  spendShare,
  summarizeAiOverview,
  type AiOverviewStatus,
} from './organization-ai-overview-model'

type Props = Readonly<{
  onUpdateSeen?: (update: MerchantAiNoticeUpdate) => Promise<unknown>
  overview: MerchantAiOverview
  spend: AiOrganizationMonthSpend | undefined
  spendFailure?: Readonly<{ onRetry: () => void; retrying: boolean }> | undefined
  progressByProperty: ReadonlyMap<string, ReviewAnalysisProgress | undefined>
}>

function propertySummary(
  entry: MerchantAiOverview['properties'][number],
  status: AiOverviewStatus,
) {
  switch (status) {
    case 'paused':
      return aiPauseReason(entry.pauseReason)
    case 'not_now':
      return 'You chose not to use AI here for now'
    case 'off':
      return 'Choose whether to use AI here'
    case 'turned_off':
      return 'AI features are turned off'
    case 'on':
      // Recorded consent keeps the name of a feature that no longer exists.
      return entry.capabilities
        .filter((capability) => capability !== 'property_trends')
        .map(aiCapabilityLabel)
        .join(' · ')
  }
}

function MonthlySpend({ spend, spendFailure }: Pick<Props, 'spend' | 'spendFailure'>) {
  if (spendFailure)
    return (
      <RegionError
        size="compact"
        message="Monthly spend couldn’t be loaded."
        {...spendFailure}
      />
    )
  const share = spend ? spendShare(spend) : 0
  const percentage = Math.round(share * 100)
  return (
    <div className="space-y-3 rounded-xl bg-muted p-4 @md:p-5" aria-busy={!spend}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">Monthly spend</span>
        {spend ? (
          <span className="text-muted-foreground">
            {formatMonthYear(spend.monthStartEpochMillis, 'UTC')}
          </span>
        ) : null}
      </div>
      {spend ? (
        <>
          <div className="flex flex-wrap items-baseline gap-2 text-foreground">
            <span className={METRIC_TILE_FIGURE_CLASS}>
              {formatMicros(spend.settledMicros)}
            </span>
            <span className="text-sm text-muted-foreground">
              of {formatMicros(spend.capMicros)} limit
            </span>
            <span className="ml-auto text-sm font-medium tabular-nums">
              {percentage}%
            </span>
          </div>
          <div
            role="meter"
            aria-label="Monthly AI spend against the limit"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percentage}
            className="h-1.5 overflow-hidden rounded-full bg-border"
          >
            <div
              className={cn(
                'h-full w-full origin-left rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none',
                share >= 0.9 ? 'bg-destructive' : 'bg-link',
              )}
              style={{ transform: `scaleX(${share})` }}
            />
          </div>
          {spend.reservedMicros > 0 ? (
            <p className="text-xs text-muted-foreground">
              The percentage includes {formatMicros(spend.reservedMicros)} reserved for
              work in progress.
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Checking spend…</p>
      )}
    </div>
  )
}

/**
 * The organization's AI at a glance. Nothing here changes anything: each
 * property row opens that property's own AI settings, where consent is given
 * and features are chosen.
 */
export function OrganizationAiOverviewPage({
  overview,
  spend,
  spendFailure,
  progressByProperty,
  onUpdateSeen,
}: Props) {
  if (overview.properties.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {overview.latestUpdate && (
          <MerchantAiNoticeUpdateLine
            update={overview.latestUpdate}
            onSeen={onUpdateSeen}
          />
        )}
        <EmptyState
          icon={BrainCircuit}
          title="No properties to manage AI for"
          description="Import a property from Google, then turn on AI in its settings."
        />
      </div>
    )
  }
  const summary = summarizeAiOverview(overview.properties)

  return (
    <div className="@container flex w-full min-w-0 flex-col gap-4">
      {overview.latestUpdate && (
        <MerchantAiNoticeUpdateLine
          update={overview.latestUpdate}
          onSeen={onUpdateSeen}
        />
      )}
      <MetricStrip aria-label="AI at a glance" variant="ruled">
        <Metric label="AI on">
          <MetricValue value={`${summary.on} of ${summary.total}`} />
        </Metric>
        <Metric label="Needs attention">
          <MetricValue value={String(summary.reconsent)} />
        </Metric>
        {summary.undecided > 0 ? (
          <Metric label="Not decided">
            <MetricValue value={String(summary.undecided)} />
          </Metric>
        ) : null}
      </MetricStrip>
      <section aria-labelledby="ai-overview-properties">
        <h2 id="ai-overview-properties" className="sr-only">
          Properties
        </h2>
        <ul className="divide-y border-b">
          {overview.properties.map((entry) => {
            const status = aiOverviewStatus(entry)
            // Empty where the consent names only a feature that no longer exists.
            const line = propertySummary(entry, status)
            return (
              <li key={entry.propertyId}>
                <Link
                  to="/properties/$propertyId/settings/ai"
                  params={{ propertyId: entry.propertyId }}
                  className={cn(
                    'flex min-h-16 items-center gap-2 py-3 @md:gap-3',
                    ROW_LINK_SURFACE,
                  )}
                >
                  <span className="hidden size-9 shrink-0 place-items-center rounded-lg bg-accent text-link @md:grid">
                    <Building2 className="size-4" aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1 @2xl:flex-row @2xl:items-center @2xl:gap-4">
                    <span className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                      <span className="block text-sm font-medium">
                        {entry.propertyName}
                      </span>
                      {line ? (
                        <span className="block text-xs text-muted-foreground">
                          {line}
                        </span>
                      ) : null}
                      {!entry.googleBindingActive &&
                      entry.pauseReason !== 'google_unbound' ? (
                        <StatusBadge tone="warn" label="Google not linked" />
                      ) : null}
                    </span>
                    {status === 'on' && entry.capabilities.includes('review_analysis') ? (
                      <span className="text-xs tabular-nums text-link @2xl:w-44">
                        {analysisSummary(progressByProperty.get(entry.propertyId))}
                      </span>
                    ) : null}
                  </span>
                  <span className="flex max-w-[38%] justify-end @2xl:w-48">
                    <StatusBadge status={status} map={AI_OVERVIEW_STATUS} wrap />
                  </span>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            )
          })}
        </ul>
      </section>
      <MonthlySpend spend={spend} spendFailure={spendFailure} />
    </div>
  )
}
