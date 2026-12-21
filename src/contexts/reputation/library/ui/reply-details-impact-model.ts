// The review before confirming. It covers what each staged detail change says in each language
// and the server's affected situations grouped by identical change.
import {
  SCENARIO_LANGUAGES,
  type ScenarioField,
  type ScenarioScope,
  type ScenarioState,
  type SignerForm,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type {
  DetailChange,
  ScenarioChanges,
  ScenarioImpact,
} from '../scenario-voice.contracts'
import { changeKey } from './reply-details-staging'
import type { DetailKind, ScenarioLanguage } from './reply-details-words'

type FormText = Readonly<{
  language: ScenarioLanguage
  before: string | null
  after: string | null
}>
export type DetailChangeSummary = Readonly<{
  key: string
  action: DetailChange['action']
  kind: DetailKind
  label: string
  forms: readonly FormText[]
}>
export type ImpactSituation = Readonly<{
  scope: ScenarioScope
  rating: number | null
  retainedGroup: boolean
  beforeSource: string
  afterSource: string
}>
export type ImpactGroup = Readonly<{
  key: string
  field: ScenarioField | 'split'
  before: string | null
  after: string | null
  /** Every setting the old or new value comes from, in first-seen order. */
  sources: readonly string[]
  situations: readonly ImpactSituation[]
}>

type Forms = VoiceDetail['forms']

/** A signer reads as its parts joined with commas, as in “Maria Ivanova, Front office manager”. */
export function formText(form: string | SignerForm | undefined): string | null {
  if (form === undefined) return null
  if (typeof form === 'string') return form
  return [form.name, form.title, form.team].filter(Boolean).join(', ')
}

function formOf(forms: Forms | undefined, language: ScenarioLanguage): string | null {
  const all: Partial<Record<ScenarioLanguage, string | SignerForm>> = forms ?? {}
  return formText(all[language])
}

function summary(
  change: DetailChange,
  saved: VoiceDetail | undefined,
): DetailChangeSummary | null {
  const before = saved?.forms
  const after = change.action === 'retire' ? undefined : change.forms
  const kind = change.action === 'retire' ? saved?.kind : change.kind
  const label = change.action === 'retire' ? saved?.label : change.label
  if (kind === undefined || label === undefined) return null
  const forms = SCENARIO_LANGUAGES.flatMap((language) => {
    const text = {
      language,
      before: formOf(before, language),
      after: formOf(after, language),
    }
    return text.before === null && text.after === null ? [] : [text]
  })
  return { key: changeKey(change), action: change.action, kind, label, forms }
}

/** Each staged create, replace and retirement in the order the admin staged them. */
export function detailChangeSummaries(
  state: ScenarioState,
  changes: ScenarioChanges,
): DetailChangeSummary[] {
  return changes.details.flatMap((change) => {
    const saved = state.details.find((detail) => detail.id === changeKey(change))
    const entry = summary(change, saved)
    return entry ? [entry] : []
  })
}

/** Situations with the same field and the same old and new value share one group. */
export function impactGroups(impacts: readonly ScenarioImpact[]): ImpactGroup[] {
  const groups = new Map<string, ImpactGroup>()
  for (const impact of impacts) {
    for (const change of impact.fields) {
      const key = JSON.stringify([change.field, change.before, change.after])
      const situation: ImpactSituation = {
        scope: impact.scope,
        rating: impact.rating,
        retainedGroup: impact.retainedGroup,
        beforeSource: change.beforeSource,
        afterSource: change.afterSource,
      }
      const found = groups.get(key)
      const situations = [...(found?.situations ?? []), situation]
      const sources = [
        ...new Set(
          situations.flatMap((entry) => [entry.beforeSource, entry.afterSource]),
        ),
      ]
      groups.set(key, {
        key,
        field: change.field,
        before: change.before,
        after: change.after,
        sources,
        situations,
      })
    }
  }
  return [...groups.values()]
}
