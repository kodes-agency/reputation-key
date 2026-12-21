// Retiring a confirmed detail, or discarding one not saved yet. Every remaining use is
// replaced or left out by the admin's explicit choice first, so no reply falls back
// to another signer or contact unseen. Undo restores exactly the settings it wrote.
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  scopeKey,
  type ScenarioScope,
  type ScenarioSettings,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type {
  DetailChange,
  ScenarioChanges,
  ScenarioRowChange,
} from '../scenario-voice.contracts'
import {
  attempt,
  prospectiveDirectory,
  stagedChange,
  unstageDetail,
} from './reply-details-staging'
import { FIELD_OF, detailUses, type DetailField } from './reply-details-uses'
import { KIND_NOUN, compareScopes } from './reply-details-words'

type Part = NonNullable<ScenarioSettings['signature']>
export type RetireChoice =
  | Readonly<{ action: 'omit' }>
  | Readonly<{ action: 'use'; value: string }>
type Prior = Readonly<{ set: Part }> | Readonly<{ reset: true }> | null
type RowRestore = Readonly<{
  scope: ScenarioScope
  field: DetailField
  written: Part
  prior: Prior
}>
export type RetireRestore = Readonly<{
  detail: DetailChange | null
  rows: readonly RowRestore[]
}>
export type RetireResult =
  | Readonly<{ status: 'staged'; changes: ScenarioChanges; restore: RetireRestore }>
  | Readonly<{ status: 'invalid'; message: string }>

const same = (a: unknown, b: unknown) => canonicalizeRfc8785(a) === canonicalizeRfc8785(b)

function covers(
  detail: VoiceDetail,
  languages: readonly ScenarioScope['language'][],
): boolean {
  const forms: Partial<Record<ScenarioScope['language'], unknown>> = detail.forms
  return languages.every((language) => {
    const needed = language === 'all' ? BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS : [language]
    return needed.every((group) => (forms[group] ?? forms.all) !== undefined)
  })
}

const PARENT: Readonly<
  Partial<Record<ScenarioScope['scenario'], ScenarioScope['scenario']>>
> = {
  star_1: 'stars_1_2',
  star_2: 'stars_1_2',
  star_4: 'stars_4_5',
  star_5: 'stars_4_5',
}

function rowScope({ scenario, language, topic }: ScenarioScope): ScenarioScope {
  return { scenario, language, topic }
}

function splitOpen(view: ScenarioState, scenario: ScenarioScope['scenario']): boolean {
  const parent = PARENT[scenario]
  if (parent === undefined) return true
  return parent === 'stars_1_2' ? view.splitLow : view.splitHigh
}

/**
 * Every setting that needs an explicit choice before the detail goes. These are the
 * settings that choose it after the staged changes, plus each saved setting that chose
 * it and that the staged changes leave without a value, as a reset back to inheriting
 * does. A saved star of a group being rejoined is answered on the group.
 */
export function retirementTargets(
  state: ScenarioState,
  view: ScenarioState,
  id: string,
): ScenarioScope[] {
  const after = new Map(view.rows.map((row) => [scopeKey(row), row.settings]))
  const answered = (scope: ScenarioScope, field: DetailField) =>
    after.get(scopeKey(scope))?.[field] !== undefined
  const saved = state.rows.flatMap((row) =>
    (['signature', 'contact'] as const).flatMap((field) => {
      const part = row.settings[field]
      if (part?.action !== 'use' || part.value !== id) return []
      const parent = PARENT[row.scenario]
      const merged = parent !== undefined && !splitOpen(view, row.scenario)
      const scope = merged ? { ...rowScope(row), scenario: parent } : rowScope(row)
      const covered =
        answered(scope, field) ||
        (merged && answered({ ...scope, language: 'all' }, field))
      return covered ? [] : [scope]
    }),
  )
  const targets = new Map(
    [...detailUses(view, id).direct, ...saved].map((scope) => [scopeKey(scope), scope]),
  )
  return [...targets.values()].sort(compareScopes)
}

/** Same-type details that can take over at every setting that still needs a choice. */
export function replacementChoices(
  state: ScenarioState,
  view: ScenarioState,
  id: string,
  excluded: readonly string[],
): VoiceDetail[] {
  const detail = view.details.find((entry) => entry.id === id)
  if (!detail) return []
  const languages = retirementTargets(state, view, id).map((scope) => scope.language)
  return view.details.filter(
    (entry) =>
      entry.kind === detail.kind &&
      entry.id !== id &&
      !excluded.includes(entry.id) &&
      covers(entry, languages),
  )
}

function writeRow(
  rows: readonly ScenarioRowChange[],
  scope: ScenarioScope,
  field: DetailField,
  part: Part,
): { rows: ScenarioRowChange[]; restore: RowRestore } {
  const key = scopeKey(scope)
  const index = rows.findIndex((row) => scopeKey(row) === key)
  const existing = rows[index]
  if (existing === undefined) {
    const row: ScenarioRowChange = { ...scope, set: { [field]: part }, reset: [] }
    return { rows: [...rows, row], restore: { scope, field, written: part, prior: null } }
  }
  const before = existing.set[field]
  const prior: Prior = before
    ? { set: before }
    : existing.reset.includes(field)
      ? { reset: true }
      : null
  const row: ScenarioRowChange = {
    ...existing,
    set: { ...existing.set, [field]: part },
    reset: existing.reset.filter((name) => name !== field),
  }
  return {
    rows: rows.map((item, position) => (position === index ? row : item)),
    restore: { scope, field, written: part, prior },
  }
}

function revertRow(
  rows: readonly ScenarioRowChange[],
  restore: RowRestore,
): ScenarioRowChange[] {
  const key = scopeKey(restore.scope)
  const index = rows.findIndex((row) => scopeKey(row) === key)
  const row = rows[index]
  // A setting the admin changed again since keeps their newer choice.
  if (row === undefined || !same(row.set[restore.field], restore.written))
    return [...rows]
  const { [restore.field]: _written, ...set } = row.set
  const prior = restore.prior
  const next: ScenarioRowChange = {
    ...row,
    set: prior && 'set' in prior ? { ...set, [restore.field]: prior.set } : set,
    reset: prior && 'reset' in prior ? [...row.reset, restore.field] : row.reset,
  }
  return Object.keys(next.set).length + next.reset.length === 0
    ? rows.filter((_, position) => position !== index)
    : rows.map((item, position) => (position === index ? next : item))
}

function placesMessage(noun: string, places: number): string {
  return places === 1
    ? `Choose another ${noun} or leave it out in the 1 place that uses this one.`
    : `Choose another ${noun} or leave it out in the ${places} places that use this one.`
}

type RetireInput = Readonly<{
  state: ScenarioState
  changes: ScenarioChanges
  id: string
  /** What takes the detail's place wherever it is still chosen, or null when nothing was chosen. */
  choice: RetireChoice | null
}>

/** Stage the retirement of a saved detail or discard a new one. */
export function retireDetail({ state, changes, id, choice }: RetireInput): RetireResult {
  const prior = stagedChange(changes, id)
  const base = unstageDetail(changes, id)
  // Read the entry and its uses with its own staged change, so a new entry is found too.
  const view = prospectiveDirectory(state, changes)
  const detail = view.state.details.find((entry) => entry.id === id)
  if (!detail)
    return { status: 'invalid', message: 'This detail is no longer in the list.' }
  const noun = KIND_NOUN[detail.kind]
  const direct = retirementTargets(state, view.state, id)
  if (direct.length > 0 && choice === null)
    return { status: 'invalid', message: placesMessage(noun, direct.length) }
  if (
    choice?.action === 'use' &&
    direct.length > 0 &&
    !replacementChoices(state, view.state, id, view.retiring).some(
      (entry) => entry.id === choice.value,
    )
  )
    return {
      status: 'invalid',
      message: `Choose a ${noun} that has a version for every language these settings use.`,
    }
  const field = FIELD_OF[detail.kind]
  const part: Part =
    choice?.action === 'use' ? { action: 'use', value: choice.value } : { action: 'omit' }
  let rows: ScenarioRowChange[] = [...base.rows]
  const restores: RowRestore[] = []
  for (const scope of direct) {
    const written = writeRow(rows, rowScope(scope), field, part)
    rows = written.rows
    restores.push(written.restore)
  }
  const saved = state.details.find((entry) => entry.id === id)
  const retire: DetailChange[] = saved
    ? [{ action: 'retire', id, expectedRevision: saved.revision }]
    : []
  const next: ScenarioChanges = { ...base, rows, details: [...base.details, ...retire] }
  const problem = attempt(state, next).problem
  if (problem !== null && problem !== attempt(state, changes).problem)
    return { status: 'invalid', message: problem }
  return { status: 'staged', changes: next, restore: { detail: prior, rows: restores } }
}

/** Take a retirement back. The entry's earlier change returns and each written setting reverts. */
export function undoRetirement(
  changes: ScenarioChanges,
  id: string,
  restore: RetireRestore,
): ScenarioChanges {
  const rows = restore.rows.reduce(revertRow, [...changes.rows])
  const details = unstageDetail(changes, id).details
  return {
    ...changes,
    rows,
    details: restore.detail ? [...details, restore.detail] : details,
  }
}
