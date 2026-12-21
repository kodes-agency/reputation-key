import { proposeScenarioChanges } from '#/contexts/reputation/library/scenario-changes.contracts'
import type {
  DetailChange,
  ScenarioChanges,
  ScenarioCommand,
  ScenarioRowChange,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  scopeKey,
  type ScenarioField,
  type ScenarioMode,
  type ScenarioScope,
  type ScenarioSettings,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import {
  modeChanges,
  type ResolvedScenarioVoice,
} from '#/shared/reply-library/scenario-voice'
import {
  isSplit,
  savedRow,
  splitChildren,
  type SplitSide,
} from './reply-scenario-situations'

/** A mode the admin chose here, and the change set it proposed when chosen. */
export type StagedMode = Readonly<{ mode: ScenarioMode; proposed: ScenarioSettings }>

/** Unsaved work at one situation. `set` and `reset` are the admin's own edits. */
export type ScopeDraft = Readonly<{
  scope: ScenarioScope
  set: ScenarioSettings
  reset: readonly ScenarioField[]
  mode: StagedMode | null
}>

export type ScenarioDraft = Readonly<{
  scopes: readonly ScopeDraft[]
  details: readonly DetailChange[]
  splitLow?: boolean
  splitHigh?: boolean
}>

export const EMPTY_SCENARIO_DRAFT: ScenarioDraft = { scopes: [], details: [] }

export type Versions = Readonly<{ account: number; property: number }>

function same(a: unknown, b: unknown): boolean {
  return canonicalizeRfc8785(a) === canonicalizeRfc8785(b)
}

function without<T extends object>(value: T, field: PropertyKey): T {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== field)) as T
}

function emptyScope(scope: ScenarioScope): ScopeDraft {
  return { scope, set: {}, reset: [], mode: null }
}

export function scopeDraft(draft: ScenarioDraft, scope: ScenarioScope): ScopeDraft {
  const key = scopeKey(scope)
  return draft.scopes.find((item) => scopeKey(item.scope) === key) ?? emptyScope(scope)
}

function isEmpty(item: ScopeDraft): boolean {
  return (
    Object.keys(item.set).length === 0 && item.reset.length === 0 && item.mode === null
  )
}

function putScope(draft: ScenarioDraft, item: ScopeDraft): ScenarioDraft {
  const key = scopeKey(item.scope)
  const others = draft.scopes.filter((entry) => scopeKey(entry.scope) !== key)
  return { ...draft, scopes: isEmpty(item) ? others : [...others, item] }
}

function dropProposed(mode: StagedMode | null, field: ScenarioField): StagedMode | null {
  if (mode === null || field === 'mode') return field === 'mode' ? null : mode
  return { ...mode, proposed: without(mode.proposed, field) }
}

/** The admin chose a value for one field. A choice equal to the saved one is no change. */
export function setField<F extends ScenarioField>(
  draft: ScenarioDraft,
  state: ScenarioState,
  scope: ScenarioScope,
  field: F,
  value: NonNullable<ScenarioSettings[F]>,
): ScenarioDraft {
  return setOne(draft, state, scope, field, value)
}

/**
 * Follow the inherited value again. A saved override is staged for removal. An unsaved
 * edit is simply dropped. An omission is a value of its own, so it is set, never reset.
 */
export function resetField(
  draft: ScenarioDraft,
  state: ScenarioState,
  scope: ScenarioScope,
  field: ScenarioField,
): ScenarioDraft {
  const item = scopeDraft(draft, scope)
  const saved = savedRow(state, scope)?.settings[field] !== undefined
  const reset = item.reset.filter((entry) => entry !== field)
  return putScope(draft, {
    ...item,
    set: without(item.set, field),
    reset: saved ? [...reset, field] : reset,
    mode: dropProposed(item.mode, field),
  })
}

/** Undo an unsaved edit of one field: its change, its reset or its mode proposal. */
export function discardField(
  draft: ScenarioDraft,
  scope: ScenarioScope,
  field: ScenarioField,
): ScenarioDraft {
  const item = scopeDraft(draft, scope)
  return putScope(draft, {
    ...item,
    set: without(item.set, field),
    reset: item.reset.filter((entry) => entry !== field),
    mode: dropProposed(item.mode, field),
  })
}

/** The values set at this scope after the admin's own edits. Mode proposals are not explicit. */
export function explicitSettings(
  state: ScenarioState,
  draft: ScenarioDraft,
  scope: ScenarioScope,
): ScenarioSettings {
  const item = scopeDraft(draft, scope)
  const saved = savedRow(state, scope)?.settings ?? {}
  const kept = Object.fromEntries(
    Object.entries(saved).filter(
      ([field]) => !item.reset.some((entry) => entry === field),
    ),
  ) as ScenarioSettings
  return without({ ...kept, ...item.set }, 'mode')
}

/**
 * Choose a mode at this scope. Its change set is prepared once from the situation as it
 * stands without any earlier mode choice. Explicit edits, omissions and details stay.
 */
export function selectMode(
  draft: ScenarioDraft,
  state: ScenarioState,
  scope: ScenarioScope,
  mode: ScenarioMode,
  current: ResolvedScenarioVoice,
): ScenarioDraft {
  const item = scopeDraft(draft, scope)
  const explicit = explicitSettings(state, draft, scope)
  const proposed = modeChanges(mode, current, explicit)
  const savedMode = savedRow(state, scope)?.settings.mode
  const onlyMode = Object.keys(proposed).every((field) => field === 'mode')
  const staged = savedMode === mode && onlyMode ? null : { mode, proposed }
  return putScope(draft, {
    ...item,
    set: without(item.set, 'mode'),
    reset: item.reset.filter((field) => field !== 'mode'),
    mode: staged,
  })
}

export function clearMode(draft: ScenarioDraft, scope: ScenarioScope): ScenarioDraft {
  const item = scopeDraft(draft, scope)
  return putScope(draft, { ...item, mode: null })
}

/** The mode this scope will save: a staged choice first, then a saved one. */
export function chosenMode(
  state: ScenarioState,
  draft: ScenarioDraft,
  scope: ScenarioScope,
): ScenarioMode | null {
  const item = scopeDraft(draft, scope)
  if (item.mode !== null) return item.mode.mode
  if (item.reset.includes('mode')) return null
  return savedRow(state, scope)?.settings.mode ?? null
}

/** The rows a merge removes: every saved setting of the group's single stars. */
export function mergeLosses(state: ScenarioState, side: SplitSide) {
  const children = splitChildren(side)
  return state.rows.filter((row) => children.includes(row.scenario))
}

/** Split a rating group or join it again. A merge drops unsaved work on its single stars. */
export function setSplit(
  draft: ScenarioDraft,
  state: ScenarioState,
  side: SplitSide,
  on: boolean,
): ScenarioDraft {
  const field = side === 'low' ? 'splitLow' : 'splitHigh'
  const base = without(draft, field)
  const next = on === isSplit(state, side) ? base : { ...base, [field]: on }
  if (on) return next
  return {
    ...next,
    scopes: next.scopes.filter(
      (item) => !splitChildren(side).includes(item.scope.scenario),
    ),
  }
}

/** The prospective split of a group, with any unsaved choice. */
export function splitWith(
  state: ScenarioState,
  draft: ScenarioDraft,
  side: SplitSide,
): boolean {
  const staged = side === 'low' ? draft.splitLow : draft.splitHigh
  return staged ?? isSplit(state, side)
}

export function setDetails(
  draft: ScenarioDraft,
  details: readonly DetailChange[],
): ScenarioDraft {
  return { ...draft, details }
}

function rowChange(state: ScenarioState, item: ScopeDraft): ScenarioRowChange | null {
  const saved = savedRow(state, item.scope)?.settings ?? {}
  const merged: ScenarioSettings = { ...item.mode?.proposed, ...item.set }
  const set = Object.fromEntries(
    Object.entries(merged).filter(
      ([field, value]) => !same(saved[field as ScenarioField] ?? null, value ?? null),
    ),
  ) as ScenarioSettings
  const reset = item.reset.filter(
    (field) => saved[field] !== undefined && !Object.hasOwn(set, field),
  )
  if (Object.keys(set).length === 0 && reset.length === 0) return null
  return { ...item.scope, set, reset }
}

/** The sparse change to send: only touched fields, details and splits that differ. */
export function toChanges(state: ScenarioState, draft: ScenarioDraft): ScenarioChanges {
  const rows = draft.scopes.flatMap((item) => {
    const change = rowChange(state, item)
    return change === null ? [] : [change]
  })
  return {
    rows,
    details: [...draft.details],
    ...(draft.splitLow !== undefined && draft.splitLow !== state.splitLow
      ? { splitLow: draft.splitLow }
      : {}),
    ...(draft.splitHigh !== undefined && draft.splitHigh !== state.splitHigh
      ? { splitHigh: draft.splitHigh }
      : {}),
  }
}

export function hasChanges(changes: ScenarioChanges): boolean {
  return (
    changes.rows.length > 0 ||
    changes.details.length > 0 ||
    changes.splitLow !== undefined ||
    changes.splitHigh !== undefined
  )
}

export type Prospect =
  | Readonly<{ status: 'ready'; state: ScenarioState; changed: boolean }>
  | Readonly<{ status: 'invalid' | 'conflict'; message: string }>

/** The settings as they would be with these changes. Nothing to change is the saved state. */
export function prospectiveState(
  state: ScenarioState,
  changes: ScenarioChanges,
): Prospect {
  if (!hasChanges(changes)) return { status: 'ready', state, changed: false }
  return proposeScenarioChanges(state, changes)
}

type CommandInput = Readonly<{
  propertyId: string
  versions: Versions
  changes: ScenarioChanges
}>

export function previewCommand(
  input: CommandInput,
): Extract<ScenarioCommand, { kind: 'preview' }> {
  return {
    kind: 'preview',
    propertyId: input.propertyId,
    scope: 'property',
    expectedAccountVersion: input.versions.account,
    expectedPropertyVersion: input.versions.property,
    changes: input.changes,
  }
}

/** The apply that follows a reviewed preview: the same patch, facts and versions. */
export function applyCommand(
  preview: Extract<ScenarioCommand, { kind: 'preview' }>,
  confirmation: string,
): Extract<ScenarioCommand, { kind: 'apply' }> {
  return { ...preview, kind: 'apply', confirmation }
}

/** What a review was made for. Any change to it makes the review stale. */
export function reviewBasis(
  command: Extract<ScenarioCommand, { kind: 'preview' }>,
): string {
  return canonicalizeRfc8785(command)
}

export type FieldConflict = Readonly<{ scope: ScenarioScope; field: ScenarioField }>

function touched(item: ScopeDraft): readonly ScenarioField[] {
  const fields = new Set<ScenarioField>([
    ...(Object.keys(item.set) as ScenarioField[]),
    ...item.reset,
    ...(item.mode === null ? [] : (Object.keys(item.mode.proposed) as ScenarioField[])),
  ])
  return [...fields]
}

/**
 * Unsaved edits whose saved value changed since editing began. Independent edits are kept;
 * these need the admin to decide before a new preview.
 */
export function overlappingEdits(
  original: ScenarioState,
  latest: ScenarioState,
  draft: ScenarioDraft,
): readonly FieldConflict[] {
  return draft.scopes.flatMap((item) =>
    touched(item)
      .filter(
        (field) =>
          !same(
            savedRow(original, item.scope)?.settings[field] ?? null,
            savedRow(latest, item.scope)?.settings[field] ?? null,
          ),
      )
      .map((field) => ({ scope: item.scope, field })),
  )
}

/** Drop the listed edits, keeping every other unsaved choice. */
export function dropEdits(
  draft: ScenarioDraft,
  conflicts: readonly FieldConflict[],
): ScenarioDraft {
  return conflicts.reduce(
    (next, { scope, field }) => discardField(next, scope, field),
    draft,
  )
}

function sameValue(a: unknown, b: unknown): boolean {
  return same(a ?? null, b ?? null)
}

/**
 * Take in a change made by the details directory: its detail changes, and any situation
 * the admin chose to repoint or leave out so an entry can be retired.
 */
export function absorbChanges(
  draft: ScenarioDraft,
  state: ScenarioState,
  next: ScenarioChanges,
): ScenarioDraft {
  const current = toChanges(state, draft)
  const withRows = next.rows.reduce((result, row) => {
    const { set, reset, ...scope } = row
    const before = current.rows.find((item) => scopeKey(item) === scopeKey(scope))
    const staged = (Object.keys(set) as ScenarioField[]).reduce((acc, field) => {
      if (sameValue(before?.set[field], set[field])) return acc
      const value = set[field]
      return value === undefined ? acc : setOne(acc, state, scope, field, value)
    }, result)
    return reset
      .filter((field) => !before?.reset.includes(field))
      .reduce((acc, field) => resetField(acc, state, scope, field), staged)
  }, draft)
  return { ...withRows, details: [...next.details] }
}

function setOne(
  draft: ScenarioDraft,
  state: ScenarioState,
  scope: ScenarioScope,
  field: ScenarioField,
  value: NonNullable<ScenarioSettings[ScenarioField]>,
): ScenarioDraft {
  const item = scopeDraft(draft, scope)
  const saved = savedRow(state, scope)?.settings[field]
  const set = without(item.set, field)
  return putScope(draft, {
    ...item,
    set: saved !== undefined && same(saved, value) ? set : { ...set, [field]: value },
    reset: item.reset.filter((entry) => entry !== field),
    mode: dropProposed(item.mode, field),
  })
}
