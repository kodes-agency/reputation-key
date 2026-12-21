import { isDeepStrictEqual } from 'node:util'
import {
  splitStar,
  starGroup,
  type WrittenScenario,
  type ScenarioTopic,
} from '#/shared/reply/reply-scenario-cases'
import {
  scopeKey,
  scenarioFieldSchema,
  type ScenarioState,
  type ScenarioField,
  type ScenarioSettings,
  type ScenarioScope,
} from '#/shared/reply-library/scenario-settings'
import type { ScenarioImpact } from './scenario-voice.contracts'

type Use = {
  scenario: WrittenScenario | null
  topic: ScenarioTopic | null
  rating: number
  languageTag: string
}
type EditedScope = {
  scope: ScenarioScope
  before: ScenarioSettings
  after: ScenarioSettings
  fields: ScenarioField[]
}
function ref(value: ScenarioSettings[ScenarioField]): string | null {
  if (value && typeof value === 'object' && 'action' in value && value.action === 'use')
    return value.value
  return null
}
function editedScopes(before: ScenarioState, after: ScenarioState): EditedScope[] {
  const old = new Map(before.rows.map((row) => [scopeKey(row), row]))
  const next = new Map(after.rows.map((row) => [scopeKey(row), row]))
  const revisions = new Map(before.details.map((detail) => [detail.id, detail.revision]))
  const changed = new Set(
    after.details
      .filter((detail) => revisions.get(detail.id) !== detail.revision)
      .map((detail) => detail.id),
  )
  const result: EditedScope[] = []
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(key)
    const b = next.get(key)
    const row = a ?? b
    if (!row) continue
    const { scenario, language, topic } = row
    const fields = scenarioFieldSchema.options.filter((field) => {
      const prior = a?.settings[field]
      const value = b?.settings[field]
      if (!isDeepStrictEqual(prior, value)) return true
      const id = field === 'contact' || field === 'signature' ? ref(value) : null
      return id !== null && changed.has(id)
    })
    if (fields.length)
      result.push({
        scope: { scenario, language, topic },
        before: a?.settings ?? {},
        after: b?.settings ?? {},
        fields,
      })
  }
  return result
}

function covers(scope: ScenarioScope, use: Use) {
  if (scope.language !== 'all' && scope.language !== use.languageTag) return false
  if (use.scenario === null)
    return (
      scope.scenario === starGroup(use.rating) || scope.scenario === splitStar(use.rating)
    )
  return (
    scope.scenario === use.scenario &&
    (scope.topic === 'base' || scope.topic === use.topic)
  )
}
function description(
  value: ScenarioSettings[ScenarioField],
  state: ScenarioState,
  field: ScenarioField,
): string | null {
  if (value === undefined) return 'Inherit'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'string') return value
  if ('min' in value) return value.min + '–' + value.max + ' words'
  if (value.action === 'omit') return null
  if (field === 'contact' || field === 'signature') {
    const detail = state.details.find((item) => item.id === value.value)
    return detail ? detail.label + ' · revision ' + detail.revision : null
  }
  return value.value
}

/** Limit expensive rendering to affected descendants. Preserve a stored choice
 * even if every active language currently has a more specific override. */
export function affectedScenarios(before: ScenarioState, after: ScenarioState) {
  const edits = editedScopes(before, after)
  const revised = new Set(
    edits.flatMap((edit) =>
      edit.fields.map((field) => scopeKey(edit.scope) + '/' + field),
    ),
  )
  return {
    includes(use: Use) {
      if (use.scenario === null) {
        if (use.rating < 3 && before.splitLow !== after.splitLow) return true
        if (use.rating > 3 && before.splitHigh !== after.splitHigh) return true
      }
      return edits.some((edit) => covers(edit.scope, use))
    },
    revised(field: ScenarioField, source: string) {
      return revised.has(source + '/' + field)
    },
    masked(impacts: readonly ScenarioImpact[]): ScenarioImpact[] {
      const seen = new Set(
        impacts.flatMap((impact) =>
          impact.fields.flatMap((f) => [
            f.beforeSource + '/' + f.field,
            f.afterSource + '/' + f.field,
          ]),
        ),
      )
      const hidden: ScenarioImpact[] = []
      for (const edit of edits) {
        const key = scopeKey(edit.scope)
        const fields = edit.fields
          .filter((field) => !seen.has(key + '/' + field))
          .map((field) => ({
            field,
            before: description(edit.before[field], before, field),
            after: description(edit.after[field], after, field),
            beforeSource: key,
            afterSource: key,
          }))
        if (fields.length)
          hidden.push({
            scope: edit.scope,
            rating: null,
            storedOnly: true,
            retainedGroup: false,
            fields,
          })
      }
      return hidden
    },
  }
}
