import { z } from 'zod/v4'
import type { BodyStyle, ScenarioMode } from '#/shared/reply-library/scenario-settings'
import type { ScenarioParts } from '#/shared/reply-library/scenario-reply'
import {
  detailValuesSchema,
  localDetailIdSchema,
  scenarioFieldSchema,
  scenarioRowSchema,
  scenarioScopeSchema,
  scenarioSettingsSchema,
  scopeKey,
  type ScenarioField,
  type ScenarioScope,
} from '#/shared/reply-library/scenario-settings'

const rowChangeSchema = z
  .strictObject({
    ...scenarioScopeSchema.shape,
    set: scenarioSettingsSchema,
    reset: z.array(scenarioFieldSchema).max(scenarioFieldSchema.options.length),
  })
  .superRefine(({ set, reset, ...scope }, ctx) => {
    const settings = scenarioRowSchema.safeParse({ ...scope, settings: set })
    if (!settings.success)
      for (const issue of settings.error.issues) {
        ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path })
      }
    if (Object.keys(set).length + reset.length === 0)
      ctx.addIssue({ code: 'custom', message: 'Choose a change or reset a field.' })
    if (
      new Set(reset).size !== reset.length ||
      reset.some((field) => Object.hasOwn(set, field))
    )
      ctx.addIssue({ code: 'custom', message: 'Change each field only once.' })
  })

const create = {
  action: z.literal('create'),
  localId: localDetailIdSchema,
  confirmed: z.literal(true),
}
const existing = { id: z.uuid(), expectedRevision: z.int().positive() }
const replace = { action: z.literal('replace'), ...existing, confirmed: z.literal(true) }
const [contact, signer] = detailValuesSchema.options
const detailChangeSchema = z.union([
  contact.extend(create),
  signer.extend(create),
  contact.extend(replace),
  signer.extend(replace),
  z.strictObject({ action: z.literal('retire'), ...existing }),
])
export type ScenarioRowChange = z.infer<typeof rowChangeSchema>
export type DetailChange = z.infer<typeof detailChangeSchema>

// Seven written cases with four topics, three grouped ratings, four children,
// and four language scopes. No client-supplied list of uses is authoritative.
const MAX_ROWS = 4 * (7 * 4 + 3 + 4)
function hasMissingValue(value: unknown): boolean {
  if (value === undefined) return true
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.values(value).some(hasMissingValue)
  )
}

function invalidDetailChoice(
  set: z.infer<typeof scenarioSettingsSchema>,
  entries: ReadonlyMap<string, DetailChange>,
) {
  return (
    [
      [set.signature, 'signer'],
      [set.contact, 'contact'],
    ] as const
  ).filter(([part, kind]) => {
    if (part?.action !== 'use') return false
    const entry = entries.get(part.value)
    return entry
      ? entry.action === 'retire' || entry.kind !== kind
      : part.value.startsWith('new-')
  })
}
export const scenarioChangesSchema = z
  .strictObject({
    rows: z.array(rowChangeSchema).max(MAX_ROWS),
    details: z.array(detailChangeSchema).max(MAX_ROWS * 2),
    splitLow: z.boolean().optional(),
    splitHigh: z.boolean().optional(),
  })
  .superRefine((changes, ctx) => {
    const { rows, details, splitLow, splitHigh } = changes
    const fault = (message: string) => ctx.addIssue({ code: 'custom', message })
    if (hasMissingValue(changes))
      fault('Give every changed field a value or explicitly reset it.')
    if (
      !rows.length &&
      !details.length &&
      splitLow === undefined &&
      splitHigh === undefined
    )
      fault('Choose a change to preview.')
    if (new Set(rows.map(scopeKey)).size !== rows.length)
      fault('Change each situation once per language and topic.')
    const entries = new Map<string, DetailChange>()
    for (const entry of details) {
      const key = entry.action === 'create' ? entry.localId : entry.id
      if (entries.has(key)) fault('Change each shared detail only once.')
      entries.set(key, entry)
    }
    for (const { set } of rows) {
      for (const _part of invalidDetailChoice(set, entries))
        fault('Choose a confirmed detail of the right type.')
    }
  })
export type ScenarioChanges = z.infer<typeof scenarioChangesSchema>

export type ScenarioFacts = Readonly<{
  propertyName: string
  languageTag: string | null
}>

/** Regional variants can share wording but never a confirmation. */
export function sameScenarioFacts(
  left: ScenarioFacts | undefined,
  right: ScenarioFacts | undefined,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.propertyName === right.propertyName &&
    left.languageTag === right.languageTag
  )
}
/** Bounds the sealed settings-v1 envelope well below the 16 KiB service limit. */
export const SETTINGS_CONFIRMATION_MAX_LENGTH = 2048
// Pre-release B receipt; refused by the server once sealed credentials are active.
const legacyConfirmation = z.string().regex(/^v1\.[0-9]{13}\.[a-f0-9]{64}$/u)
// Opaque to the browser: the server redeems it with the shared web credentials.
const sealedConfirmation = z
  .string()
  .max(SETTINGS_CONFIRMATION_MAX_LENGTH)
  .regex(
    /^rv1\.settings-v1\.[a-z][a-z0-9_-]{0,31}\.[a-z][a-z0-9_-]{0,31}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/u,
  )
const command = {
  propertyId: z.uuid(),
  scope: z.literal('property'),
  expectedAccountVersion: z.int().nonnegative(),
  expectedPropertyVersion: z.int().nonnegative(),
  changes: scenarioChangesSchema,
}
export const scenarioCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...command, kind: z.literal('preview') }),
  z.strictObject({
    ...command,
    kind: z.literal('apply'),
    confirmation: z.union([legacyConfirmation, sealedConfirmation]),
  }),
])
export type ScenarioCommand = z.infer<typeof scenarioCommandSchema>
export type ScenarioPreview = Extract<ScenarioCommand, { kind: 'preview' }>
export type ScenarioApply = Extract<ScenarioCommand, { kind: 'apply' }>

export type ScenarioImpact = {
  storedOnly?: boolean
  scope: ScenarioScope
  rating: number | null
  retainedGroup: boolean
  fields: readonly {
    field: ScenarioField | 'split'
    before: string | null
    after: string | null
    beforeSource: string
    afterSource: string
  }[]
}
export type ScenarioIllustration = {
  previewOnly?: true
  scope: ScenarioScope
  rating: number
  guest: string
  reply: string | null
  message: string | null
  shortPhraseLost: boolean
}
export type ScenarioComparison = {
  impacts: readonly ScenarioImpact[]
  examples: readonly ScenarioIllustration[]
  changed: boolean
  facts: ScenarioFacts
}
export type EffectiveScenarioChoice = {
  scope: ScenarioScope
  rating: number
  mode: ScenarioMode
  style: BodyStyle
  namePlacement: 'greeting' | 'in_sentence' | null
  parts: ScenarioParts
}
export type ScenarioResult =
  | { status: 'preview'; confirmation: string; comparison: ScenarioComparison }
  | { status: 'saved' | 'unchanged' }
  | { status: 'conflict' | 'invalid'; message: string; comparison?: ScenarioComparison }
