import { pruneFrameOrders } from './library-rotation.server'
import { isDeepStrictEqual } from 'node:util'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { organization } from '#/shared/db/schema/auth'
import { properties } from '#/shared/db/schema/property.schema'
import {
  organizationReplyVoices,
  propertyReplyVoices,
} from '#/shared/db/schema/reply-library.schema'
import {
  replyScenarioVoices as scopes,
  replyVoiceDetails as details,
} from '#/shared/db/schema/reply-scenario-voice.schema'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  scenarioRowSchema,
  scopeKey,
  voiceDetailSchema,
  type ScenarioRow,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import { deliveryForProperty } from '../replies/reply-access.server'
import { reviewError } from '../domain/review-errors'
import type {
  ScenarioActor,
  ScenarioCommandRequest,
  ScenarioVoiceAuthority,
} from './reply-library-repository.port.server'
import { voiceFromRow } from './reply-voice-storage.server'
import { prepareScenarioCommand } from './scenario-confirmation.server'
import { scenarioCommandSchema, type ScenarioResult } from './scenario-voice.contracts'

type Splits = Pick<ScenarioState, 'splitLow' | 'splitHigh'>
function storedRow(row: typeof scopes.$inferSelect): ScenarioRow {
  const { scenario, language, topic, settings, contactId, signerId } = row
  // A directory reference must always come from a tenant- and kind-checked column.
  for (const field of ['contact', 'signature']) {
    const value = settings[field]
    if (value !== undefined && !isDeepStrictEqual(value, { action: 'omit' }))
      throw reviewError('invalid_input', 'Review the saved reply parts.')
  }
  return scenarioRowSchema.parse({
    scenario,
    language,
    topic,
    settings: {
      ...settings,
      ...(contactId ? { contact: { action: 'use', value: contactId } } : {}),
      ...(signerId ? { signature: { action: 'use', value: signerId } } : {}),
    },
  })
}

export async function loadScenarioState(
  tx: Tx,
  org: OrganizationId,
  property: PropertyId,
  flags: Splits | undefined,
  lock: boolean,
): Promise<ScenarioState> {
  const directory = tx
    .select()
    .from(details)
    .where(and(eq(details.organizationId, org), eq(details.propertyId, property)))
    .orderBy(details.id)
  const entries = await (lock ? directory.for('update') : directory)
  const choices = tx
    .select()
    .from(scopes)
    .where(and(eq(scopes.organizationId, org), eq(scopes.propertyId, property)))
    .orderBy(scopes.scenario, scopes.language, scopes.topic)
  const rows = await (lock ? choices.for('update') : choices)
  return {
    splitLow: flags?.splitLow ?? false,
    splitHigh: flags?.splitHigh ?? false,
    details: entries.map(({ id, revision, kind, label, forms }) =>
      voiceDetailSchema.parse({ id, revision, kind, label, forms }),
    ),
    rows: rows.map(storedRow),
  }
}

export async function currentVoice(
  tx: Tx,
  actor: ScenarioActor,
  authority: ScenarioVoiceAuthority,
  lock: boolean,
) {
  const { organizationId: org, propertyId: property } = actor
  // The parent serialises a first insert. Legacy account and property saves use it too.
  if (lock) {
    const [tenant] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, org))
      .for('update')
    if (!tenant) throw reviewError('property_not_found', 'Property not found')
  }
  const propertyQuery = tx
    .select({ name: properties.name, languageTag: properties.defaultReplyLanguage })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, org),
        eq(properties.id, property),
        isNull(properties.deletedAt),
        eq(properties.lifecycleState, 'active'),
      ),
    )
  const [facts] = await (lock ? propertyQuery.for('update') : propertyQuery)
  if (!facts) throw reviewError('property_not_found', 'Property not found')
  const brand = await authority.readBrand(org, property, tx)
  const accounts = tx
    .select()
    .from(organizationReplyVoices)
    .where(eq(organizationReplyVoices.organizationId, org))
  const [account] = await (lock ? accounts.for('share') : accounts)
  const voices = tx
    .select()
    .from(propertyReplyVoices)
    .where(
      and(
        eq(propertyReplyVoices.organizationId, org),
        eq(propertyReplyVoices.propertyId, property),
      ),
    )
  const [local] = await (lock ? voices.for('update') : voices)
  const state = await loadScenarioState(tx, org, property, local, lock)
  return {
    state,
    facts: {
      propertyName: brand?.displayName ?? facts.name,
      languageTag: facts.languageTag,
      brandVersion: brand?.version ?? 0,
    },
    accountVersion: account?.version ?? 0,
    propertyVersion: local?.version ?? 0,
    voice: resolveVoice(
      BUILTIN_REPLY_VOICE,
      account ? voiceFromRow(account, null) : null,
      local ? voiceFromRow(local, property) : null,
    ),
  }
}

async function writeDetails(
  tx: Tx,
  actor: ScenarioActor,
  before: ScenarioState,
  after: ScenarioState,
  at: Date,
) {
  const { organizationId, propertyId, actorId } = actor
  const ids = new Map<string, string>()
  const prior = new Map(before.details.map((detail) => [detail.id, detail]))
  for (const detail of after.details) {
    const old = prior.get(detail.id)
    if (old?.revision === detail.revision) continue
    const { kind, label, forms, revision } = detail
    const values = { kind, label, forms, revision, confirmedBy: actorId, confirmedAt: at }
    if (!old) {
      const [created] = await tx
        .insert(details)
        .values({ ...values, organizationId, propertyId })
        .returning({ id: details.id })
      if (!created) throw reviewError('invalid_row', 'Unable to confirm this detail.')
      ids.set(detail.id, created.id)
    } else {
      const rows = await tx
        .update(details)
        .set(values)
        .where(
          and(
            eq(details.organizationId, organizationId),
            eq(details.propertyId, propertyId),
            eq(details.id, detail.id),
            eq(details.kind, kind),
            eq(details.revision, old.revision),
          ),
        )
        .returning({ id: details.id })
      if (rows.length !== 1)
        throw reviewError('invalid_input', 'A shared detail changed. Review it again.')
    }
  }
  return ids
}

function rowColumns({ settings }: ScenarioRow, ids: ReadonlyMap<string, string>) {
  const { contact, signature, ...body } = settings
  return {
    settings: {
      ...body,
      ...(contact?.action === 'omit' ? { contact } : {}),
      ...(signature?.action === 'omit' ? { signature } : {}),
    },
    contactId:
      contact?.action === 'use' ? (ids.get(contact.value) ?? contact.value) : null,
    signerId:
      signature?.action === 'use' ? (ids.get(signature.value) ?? signature.value) : null,
  }
}

async function writeChoices(
  tx: Tx,
  actor: ScenarioActor,
  before: ScenarioState,
  after: ScenarioState,
  ids: ReadonlyMap<string, string>,
) {
  const { organizationId, propertyId } = actor
  const old = new Map(before.rows.map((row) => [scopeKey(row), row]))
  const target = [
    scopes.organizationId,
    scopes.propertyId,
    scopes.scenario,
    scopes.language,
    scopes.topic,
  ]
  for (const row of after.rows) {
    const { scenario, language, topic } = row
    const previous = old.get(scopeKey(row))
    old.delete(scopeKey(row))
    if (isDeepStrictEqual(row, previous)) continue
    const set = rowColumns(row, ids)
    await tx
      .insert(scopes)
      .values({ organizationId, propertyId, scenario, language, topic, ...set })
      .onConflictDoUpdate({ target, set })
  }
  for (const row of old.values()) {
    await tx
      .delete(scopes)
      .where(
        and(
          eq(scopes.organizationId, organizationId),
          eq(scopes.propertyId, propertyId),
          eq(scopes.scenario, row.scenario),
          eq(scopes.language, row.language),
          eq(scopes.topic, row.topic),
        ),
      )
  }
  // Remove obsolete references before the final delete. The foreign keys also
  // prohibit retiring a detail while even a masked group still references it.
  const retained = new Set(after.details.map((detail) => detail.id))
  for (const { id } of before.details) {
    if (!retained.has(id))
      await tx
        .delete(details)
        .where(
          and(
            eq(details.organizationId, organizationId),
            eq(details.propertyId, propertyId),
            eq(details.id, id),
          ),
        )
  }
}

async function commitChanges(
  tx: Tx,
  actor: ScenarioActor,
  version: number,
  before: ScenarioState,
  after: ScenarioState,
  at: Date,
) {
  const { organizationId, propertyId, actorId } = actor
  const values = {
    splitLow: after.splitLow,
    splitHigh: after.splitHigh,
    version: version + 1,
    updatedAt: at,
    updatedBy: actorId,
  }
  if (version === 0) {
    await tx
      .insert(propertyReplyVoices)
      .values({ ...values, organizationId, propertyId, createdAt: at })
  } else {
    const updated = await tx
      .update(propertyReplyVoices)
      .set(values)
      .where(
        and(
          eq(propertyReplyVoices.organizationId, organizationId),
          eq(propertyReplyVoices.propertyId, propertyId),
          eq(propertyReplyVoices.version, version),
        ),
      )
      .returning({ version: propertyReplyVoices.version })
    if (updated.length !== 1)
      throw reviewError('invalid_input', 'Reply settings changed. Review them again.')
  }
  const ids = await writeDetails(tx, actor, before, after, at)
  await writeChoices(tx, actor, before, after, ids)
  await pruneFrameOrders(tx, { ...actor, scope: 'property' })
}

export async function executeScenarioCommand(
  db: Database,
  clock: () => Date,
  authority: ScenarioVoiceAuthority | undefined,
  request: ScenarioCommandRequest,
): Promise<ScenarioResult> {
  const { organizationId, propertyId, actorId } = request
  const actor = { organizationId, propertyId, actorId }
  if (!authority || !actorId)
    throw reviewError('forbidden', 'Only an account admin can change reply settings.')
  if (authority.appliesTo?.(actor) === false)
    throw reviewError('invalid_input', 'Reply situations are unavailable.')
  const parsed = scenarioCommandSchema.safeParse(request.command)
  if (!parsed.success || parsed.data.propertyId !== propertyId)
    throw reviewError(
      'invalid_input',
      'Check the property and your proposed reply settings.',
    )
  const command = parsed.data
  const lock = command.kind === 'apply'
  return db.transaction(
    async (tx) => {
      const current = await currentVoice(tx, actor, authority, lock)
      if (!(await authority.authorize(tx, actor, clock())))
        throw reviewError('forbidden', 'Your access to reply settings changed.')
      const plan = prepareScenarioCommand({
        actor,
        command,
        // Keep internal delivery counters out of the admin comparison and proof.
        current: {
          ...current,
          facts: {
            propertyName: current.facts.propertyName,
            languageTag: current.facts.languageTag,
          },
        },
        key: authority.confirmationKey,
        settingsCredentials: deliveryForProperty(authority, actor)?.settingsCredentials,
        now: clock().getTime(),
      })
      if (plan.result.status === 'saved' && plan.state)
        await commitChanges(
          tx,
          actor,
          current.propertyVersion,
          current.state,
          plan.state,
          clock(),
        )
      return plan.result
    },
    lock ? undefined : { isolationLevel: 'repeatable read' },
  )
}
