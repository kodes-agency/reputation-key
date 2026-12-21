// The review an admin reads before confirming. It lists each staged detail change, every reply
// situation it reaches grouped by identical change, and labelled manual examples.
// The parent editor renders the confirm and cancel controls.
import { useId, useState } from 'react'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { ControlSize } from '#/components/ui/control-size'
import { SectionTitle } from '#/components/ui/section-title'
import { RATING_REVIEW_NOTE } from '#/shared/reply-library/scenario-examples'
import { scopeKey, type ScenarioState } from '#/shared/reply-library/scenario-settings'
import type {
  ScenarioChanges,
  ScenarioComparison,
  ScenarioIllustration,
} from '../scenario-voice.contracts'
import {
  detailChangeSummaries,
  impactGroups,
  type DetailChangeSummary,
  type ImpactGroup,
} from './reply-details-impact-model'
import {
  IMPACT_FIELD_LABEL,
  KIND_NOUN,
  LANGUAGE_LABEL,
  SCENARIO_LABEL,
  count,
  languageTagLabel,
  scopeLabel,
  sourceLabel,
} from './reply-details-words'
import { choiceWord, MODE_LABEL } from './reply-scenario-fields'

export type ReplyDetailsImpactProps = Readonly<{
  comparison: ScenarioComparison
  changes: ScenarioChanges
  state: ScenarioState
}>

const GROUPS_SHOWN = 3
const SITUATIONS_SHOWN = 3
const EXAMPLES_SHOWN = 2
const ACTION_WORD = { create: 'New', replace: 'Changed', retire: 'Removed' } as const

const shown = (value: string | null) => value ?? 'None'

function BeforeAfter({
  before,
  after,
}: Readonly<{ before: string | null; after: string | null }>) {
  return (
    <dl className="grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[4rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">Before</dt>
      <dd className="wrap-anywhere">{shown(before)}</dd>
      <dt className="text-muted-foreground">After</dt>
      <dd className="font-medium wrap-anywhere">{shown(after)}</dd>
    </dl>
  )
}

function DetailSummary({ item }: Readonly<{ item: DetailChangeSummary }>) {
  return (
    <li className="flex flex-col gap-2 py-3">
      <p className="text-sm">
        <span className="font-medium">
          {ACTION_WORD[item.action]} {KIND_NOUN[item.kind]}
        </span>{' '}
        {item.label}
      </p>
      <ul className="flex flex-col gap-2">
        {item.forms.map((form) => (
          <li key={form.language} className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">
              {LANGUAGE_LABEL[form.language]}
            </span>
            <BeforeAfter before={form.before} after={form.after} />
          </li>
        ))}
      </ul>
    </li>
  )
}

function Toggle({
  open,
  more,
  onToggle,
}: Readonly<{ open: boolean; more: string; onToggle: () => void }>) {
  return (
    <Button
      type="button"
      variant="link"
      size="inline"
      touch
      aria-expanded={open}
      onClick={onToggle}
    >
      {open ? 'Show fewer' : more}
    </Button>
  )
}

function label(field: ImpactGroup['field'], value: string | null) {
  if (value === null) return null
  if (field === 'contact' || field === 'signature') return value
  if (field === 'split' || field === 'mode') {
    const labels = field === 'split' ? SCENARIO_LABEL : MODE_LABEL
    return Object.entries(labels).find(([key]) => key === value)?.[1] ?? value
  }
  return choiceWord(value)
}

function GroupItem({ group }: Readonly<{ group: ImpactGroup }>) {
  const [open, setOpen] = useState(false)
  const situations = open ? group.situations : group.situations.slice(0, SITUATIONS_SHOWN)
  const hidden = group.situations.length - SITUATIONS_SHOWN
  const manySources = group.sources.length > 1
  return (
    <li className="flex flex-col gap-2 py-3">
      <p className="text-sm">
        <span className="font-medium">{IMPACT_FIELD_LABEL[group.field]}</span>
        <span className="text-muted-foreground">
          {' '}
          in {count(group.situations.length, 'situation', 'situations')}
        </span>
      </p>
      <BeforeAfter
        before={label(group.field, group.before)}
        after={label(group.field, group.after)}
      />
      <ul className="flex flex-col gap-0.5 text-sm">
        {situations.map((situation) => (
          <li
            key={`${scopeKey(situation.scope)}/${situation.rating}/${situation.retainedGroup}`}
          >
            {scopeLabel(situation.scope)}
            {situation.rating === null
              ? ' · saved for later inheritance'
              : ` · ${count(situation.rating, 'star', 'stars')}`}
            {situation.retainedGroup ? (
              <span className="text-muted-foreground">
                {' '}
                · setting kept for the whole group
              </span>
            ) : null}
            {manySources ? (
              <span className="text-muted-foreground">
                {' '}
                ·{' '}
                {situation.beforeSource !== situation.afterSource
                  ? `${sourceLabel(situation.beforeSource)} → `
                  : ''}
                {sourceLabel(situation.afterSource)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {manySources ? null : (
        <p className="text-sm text-muted-foreground">
          {sourceLabel(group.sources[0] ?? '')}
        </p>
      )}
      {hidden > 0 ? (
        <Toggle
          open={open}
          more={`Show ${count(hidden, 'more situation', 'more situations')}`}
          onToggle={() => setOpen(!open)}
        />
      ) : null}
    </li>
  )
}

function Example({ example }: Readonly<{ example: ScenarioIllustration }>) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="neutral">Manual example</Badge>
        <span className="text-sm font-medium">{scopeLabel(example.scope)}</span>
        <span className="text-sm text-muted-foreground">
          {count(example.rating, 'star', 'stars')}
        </span>
      </div>
      <blockquote className="text-sm text-muted-foreground wrap-anywhere">
        {example.guest}
      </blockquote>
      {example.reply === null ? (
        <p className="text-sm text-negative">
          {example.message ?? 'No reply can be written with these choices.'}
        </p>
      ) : (
        <p className="text-sm whitespace-pre-line wrap-anywhere">{example.reply}</p>
      )}
      {example.previewOnly ? (
        <p className="text-sm text-muted-foreground">{RATING_REVIEW_NOTE}</p>
      ) : null}
      {example.shortPhraseLost ? (
        <p className="text-sm text-muted-foreground">
          The previous short reply no longer fits these choices.
        </p>
      ) : null}
    </li>
  )
}

export function ReplyDetailsImpact({
  comparison,
  changes,
  state,
}: ReplyDetailsImpactProps) {
  const [allGroups, setAllGroups] = useState(false)
  const [allExamples, setAllExamples] = useState(false)
  const details = detailChangeSummaries(state, changes)
  const groups = impactGroups(comparison.impacts)
  const situations = new Set(comparison.impacts.map((impact) => scopeKey(impact.scope)))
    .size
  const visibleGroups = allGroups ? groups : groups.slice(0, GROUPS_SHOWN)
  const examples = allExamples
    ? comparison.examples
    : comparison.examples.slice(0, EXAMPLES_SHOWN)
  const { propertyName, languageTag } = comparison.facts
  const impactSummary =
    situations > 0
      ? `${count(situations, 'reply situation changes', 'reply situations change')}.`
      : comparison.changed && details.length > 0
        ? 'The directory changes. No reply wording changes.'
        : 'Replies read the same as before.'
  const id = useId()
  return (
    <ControlSize value="touch">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium" role="status">
            {impactSummary}
          </p>
          <p className="text-sm text-muted-foreground">
            {languageTag
              ? `${propertyName} uses ${languageTagLabel(languageTag)} as its default reply language.`
              : `${propertyName} has no default reply language yet.`}{' '}
            Saving changes the settings for future replies. Existing drafts and published
            replies keep their wording.
          </p>
        </div>
        {details.length > 0 ? (
          <section className="flex flex-col" aria-labelledby={`${id}-details`}>
            <SectionTitle level={3} id={`${id}-details`}>
              Contacts and signatures
            </SectionTitle>
            <ul className="flex flex-col divide-y">
              {details.map((item) => (
                <DetailSummary key={item.key} item={item} />
              ))}
            </ul>
          </section>
        ) : null}
        {groups.length > 0 ? (
          <section className="flex flex-col" aria-labelledby={`${id}-changes`}>
            <SectionTitle level={3} id={`${id}-changes`}>
              Where replies change
            </SectionTitle>
            <ul className="flex flex-col divide-y">
              {visibleGroups.map((group) => (
                <GroupItem key={group.key} group={group} />
              ))}
            </ul>
            {groups.length > GROUPS_SHOWN ? (
              <Toggle
                open={allGroups}
                more={`Show ${count(groups.length - GROUPS_SHOWN, 'more change', 'more changes')}`}
                onToggle={() => setAllGroups(!allGroups)}
              />
            ) : null}
          </section>
        ) : null}
        {comparison.examples.length > 0 ? (
          <section className="flex flex-col gap-3" aria-labelledby={`${id}-examples`}>
            <SectionTitle level={3} id={`${id}-examples`}>
              Examples
            </SectionTitle>
            <ul className="flex flex-col gap-3">
              {examples.map((example) => (
                <Example
                  key={`${scopeKey(example.scope)}/${example.rating}`}
                  example={example}
                />
              ))}
            </ul>
            {comparison.examples.length > EXAMPLES_SHOWN ? (
              <Toggle
                open={allExamples}
                more={`Show ${count(comparison.examples.length - EXAMPLES_SHOWN, 'more example', 'more examples')}`}
                onToggle={() => setAllExamples(!allExamples)}
              />
            ) : null}
          </section>
        ) : null}
      </div>
    </ControlSize>
  )
}
