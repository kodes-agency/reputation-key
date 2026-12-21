import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  scenarioRowSchema,
  scopeKey,
  voiceDetailSchema,
  type ScenarioRow,
  type ScenarioScope,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import {
  scenarioChangesSchema,
  type DetailChange,
  type ScenarioChanges,
} from './scenario-voice.contracts'

type Problem = { status: 'invalid' | 'conflict'; message: string }
type Proposal = { status: 'ready'; state: ScenarioState; changed: boolean } | Problem
const invalid = (message: string): Problem => ({ status: 'invalid', message })

function changeDetail(
  entries: Map<string, VoiceDetail>,
  change: DetailChange,
): Problem | null {
  const id = change.action === 'create' ? change.localId : change.id
  const old = entries.get(id)
  if (change.action === 'create' ? !!old : old?.revision !== change.expectedRevision) {
    return {
      status: 'conflict',
      message:
        'A shared detail changed. Check its current value and review your changes again.',
    }
  }
  if (change.action === 'retire') {
    entries.delete(id)
    return null
  }
  if (old && old.kind !== change.kind)
    return invalid('Add a new detail to change its type.')
  const { label, kind, forms } = change
  const detail = voiceDetailSchema.parse({
    id,
    revision: old?.revision ?? 1,
    label,
    kind,
    forms,
  })
  if (old) {
    if (canonicalizeRfc8785(old) === canonicalizeRfc8785(detail)) return null
    detail.revision++
  }
  entries.set(id, detail)
  return null
}

function enabled({ scenario }: ScenarioScope, low: boolean, high: boolean): boolean {
  switch (scenario) {
    case 'star_1':
    case 'star_2':
      return low
    case 'star_4':
    case 'star_5':
      return high
    default:
      return true
  }
}

function validateReferences(
  row: ScenarioRow,
  entries: ReadonlyMap<string, VoiceDetail>,
): Problem | null {
  const languages =
    row.language === 'all' ? BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS : [row.language]
  for (const [part, kind] of [
    [row.settings.signature, 'signer'],
    [row.settings.contact, 'contact'],
  ] as const) {
    if (part?.action !== 'use') continue
    const detail = entries.get(part.value)
    if (detail?.kind !== kind)
      return invalid(
        `Choose a confirmed ${kind} or omit it in every affected situation before removing this detail.`,
      )
    if (languages.some((language) => !(detail.forms[language] ?? detail.forms.all)))
      return invalid(
        `Confirm the ${kind} for each selected language or choose a narrower scope.`,
      )
  }
  return null
}

function applyRows(
  rows: Map<string, ScenarioRow>,
  changes: ScenarioChanges['rows'],
  splitLow: boolean,
  splitHigh: boolean,
): Problem | null {
  for (const { set, reset, ...scope } of changes) {
    if (!enabled(scope, splitLow, splitHigh))
      return invalid('Split this group before setting a single star.')
    const key = scopeKey(scope)
    const settings = { ...rows.get(key)?.settings, ...set }
    for (const field of reset) delete settings[field]
    if (!Object.keys(settings).length) {
      rows.delete(key)
      continue
    }
    const next = scenarioRowSchema.safeParse({ ...scope, settings })
    if (!next.success)
      return invalid(
        next.error.issues[0]?.message ?? 'Review this combination of choices.',
      )
    rows.set(key, next.data)
  }
  return null
}

function hasRetiredReference(
  old: ScenarioRow,
  entries: ReadonlyMap<string, VoiceDetail>,
  rows: ReadonlyMap<string, ScenarioRow>,
  splitLow: boolean,
  splitHigh: boolean,
): boolean {
  const merged = !enabled(old, splitLow, splitHigh)
  const parent: ScenarioScope = merged
    ? {
        ...old,
        scenario:
          old.scenario === 'star_1' || old.scenario === 'star_2'
            ? 'stars_1_2'
            : 'stars_4_5',
      }
    : old
  const kept = rows.get(scopeKey(parent))?.settings
  const common = merged
    ? rows.get(scopeKey({ ...parent, language: 'all' }))?.settings
    : undefined
  return (['signature', 'contact'] as const).some((field) => {
    const part = old.settings[field]
    return (
      part?.action === 'use' &&
      !entries.has(part.value) &&
      !(kept?.[field] ?? common?.[field])
    )
  })
}

/** Works on an isolated copy. Local entry IDs remain local until a checked apply. */
export function proposeScenarioChanges(
  current: ScenarioState,
  changes: ScenarioChanges,
): Proposal {
  const parsed = scenarioChangesSchema.safeParse(changes)
  if (!parsed.success)
    return invalid(
      parsed.error.issues[0]?.message ?? 'Check the changes before continuing.',
    )
  const patch = parsed.data
  const splitLow = patch.splitLow ?? current.splitLow
  const splitHigh = patch.splitHigh ?? current.splitHigh
  const entries = new Map(current.details.map((detail) => [detail.id, detail]))
  for (const change of patch.details) {
    const fault = changeDetail(entries, change)
    if (fault) return fault
  }
  const rows = new Map(
    current.rows
      .filter((row) => enabled(row, splitLow, splitHigh))
      .map((row) => [scopeKey(row), row]),
  )
  const fault = applyRows(rows, patch.rows, splitLow, splitHigh)
  if (fault) return fault
  // Retirement cannot be a shortcut back to the legacy contact or signer.
  // A merged child must also have a deliberate choice on the retained group.
  if (
    current.rows.some((row) =>
      hasRetiredReference(row, entries, rows, splitLow, splitHigh),
    )
  )
    return invalid(
      'Choose a replacement or explicitly omit this detail in every affected situation before removing it.',
    )
  for (const row of rows.values()) {
    const fault = validateReferences(row, entries)
    if (fault) return fault
  }
  const state = {
    splitLow,
    splitHigh,
    rows: [...rows.values()],
    details: [...entries.values()],
  }
  return {
    status: 'ready',
    state,
    changed: canonicalizeRfc8785(state) !== canonicalizeRfc8785(current),
  }
}
