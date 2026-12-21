// Where a confirmed detail reaches replies. It finds the settings that choose it and every
// reply situation that inherits from each one. It follows the resolver's order, with
// topic before case, exact language before all languages, split star before group.
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  RATING_GROUPS,
  scopeKey,
  type ScenarioRow,
  type ScenarioScope,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import { SCENARIO_TOPICS, WRITTEN_SCENARIOS } from '#/shared/reply/reply-scenario-cases'
import { compareScopes } from './reply-details-words'

export type DetailField = 'signature' | 'contact'
export type DetailUseGroup = Readonly<{
  /** The setting that chooses the detail. */
  source: ScenarioScope
  /** Reply situations that use it through this setting, in a supported language. */
  situations: readonly ScenarioScope[]
}>
export type DetailUses = Readonly<{
  direct: readonly ScenarioScope[]
  groups: readonly DetailUseGroup[]
  situations: number
}>

export const FIELD_OF: Readonly<Record<VoiceDetail['kind'], DetailField>> = {
  signer: 'signature',
  contact: 'contact',
}

type Scenario = ScenarioScope['scenario']
type Situation = Readonly<{ scope: ScenarioScope; chain: readonly ScenarioScope[] }>

const scope = (
  scenario: Scenario,
  language: ScenarioScope['language'],
  topic: ScenarioScope['topic'] = 'base',
): ScenarioScope => ({ scenario, language, topic })

function writtenSituations(rows: readonly ScenarioRow[]): Situation[] {
  return WRITTEN_SCENARIOS.flatMap((scenario) => {
    // A topic is its own situation only where a setting names it. Otherwise it reads as the case.
    const topics = SCENARIO_TOPICS.filter((topic) =>
      rows.some((row) => row.scenario === scenario && row.topic === topic),
    )
    return BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap((language) => {
      const base = [scope(scenario, language), scope(scenario, 'all')] as const
      return [
        { scope: base[0], chain: base },
        ...topics.map((topic) => ({
          scope: scope(scenario, language, topic),
          chain: [
            scope(scenario, language, topic),
            scope(scenario, 'all', topic),
            ...base,
          ],
        })),
      ]
    })
  })
}

function ratingChildren(
  state: ScenarioState,
  group: (typeof RATING_GROUPS)[number],
): Scenario[] {
  if (group === 'stars_1_2' && state.splitLow) return ['star_1', 'star_2']
  if (group === 'stars_4_5' && state.splitHigh) return ['star_4', 'star_5']
  return [group]
}

function ratingSituations(state: ScenarioState): Situation[] {
  return RATING_GROUPS.flatMap((group) =>
    ratingChildren(state, group).flatMap((child) =>
      BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.map((language) => {
        const parent = [scope(group, language), scope(group, 'all')]
        const own = child === group ? [] : [scope(child, language), scope(child, 'all')]
        return { scope: scope(child, language), chain: [...own, ...parent] }
      }),
    ),
  )
}

function referencesDetail(row: ScenarioRow, field: DetailField, id: string): boolean {
  const part = row.settings[field]
  return part?.action === 'use' && part.value === id
}

/** The settings that set this field for a situation, narrowest first. */
function chooser(
  rows: ReadonlyMap<string, ScenarioRow>,
  situation: Situation,
  field: DetailField,
): ScenarioRow | null {
  for (const link of situation.chain) {
    const row = rows.get(scopeKey(link))
    if (row?.settings[field] !== undefined) return row
  }
  return null
}

function rowScope(row: ScenarioRow): ScenarioScope {
  return scope(row.scenario, row.language, row.topic)
}

/** Every setting that chooses the detail and the situations each one reaches. */
export function detailUses(state: ScenarioState, id: string): DetailUses {
  const kind = state.details.find((detail) => detail.id === id)?.kind
  const fields: readonly DetailField[] = kind
    ? [FIELD_OF[kind]]
    : ['signature', 'contact']
  const rows = new Map(state.rows.map((row) => [scopeKey(row), row]))
  const situations = [...writtenSituations(state.rows), ...ratingSituations(state)]
  const direct = state.rows
    .filter((row) => fields.some((field) => referencesDetail(row, field, id)))
    .map(rowScope)
    .sort(compareScopes)
  const groups = direct.map((source) => {
    const key = scopeKey(source)
    return {
      source,
      situations: situations
        .filter((situation) =>
          fields.some((field) => {
            const row = chooser(rows, situation, field)
            return (
              row !== null && scopeKey(row) === key && referencesDetail(row, field, id)
            )
          }),
        )
        .map((situation) => situation.scope),
    }
  })
  return {
    direct,
    groups,
    situations: groups.reduce((total, group) => total + group.situations.length, 0),
  }
}
