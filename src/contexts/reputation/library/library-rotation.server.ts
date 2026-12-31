import { and, eq, like, or, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { replyLibraryRotation as rotation } from '#/shared/db/schema/reply-scenario-voice.schema'
import type { Tx } from '#/shared/outbox/commit'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { sha256Hex } from '#/shared/domain/sha256'
import type { ReplyScenario } from '#/shared/reply/reply-scenario-cases'
import type { ReplyLibraryRef, ReplyLibraryScope } from './contracts'

type Scope = Readonly<{ organizationId: OrganizationId; propertyId: PropertyId }>
type ChangedScope =
  | (Scope & { scope: ReplyLibraryScope })
  | Readonly<{ organizationId: OrganizationId; scope: 'account'; propertyId: null }>

export type LibraryIdentity = Readonly<{ ref: ReplyLibraryRef; revision: number }> &
  (
    | Readonly<{ layer: 'builtin'; catalogue: string }>
    | Readonly<{ layer: 'property' | 'account'; templateId: string; revisionId: string }>
  )

export type LibraryOptionSet = Readonly<{ setKey: string; keys: readonly string[] }>
export type RotationChoice = Readonly<{ set: LibraryOptionSet; option: string }>

// The prefix is a private namespace for discarding obsolete orders in the owner's
// transaction. The other half commits to the exact revision and its stable keys.
const FRAME = 'f'
const layerPrefix = { builtin: '0', account: '1', property: '2' } as const
const family = (layer: LibraryIdentity['layer'], ref: ReplyLibraryRef) =>
  layerPrefix[layer] + sha256Hex('library-ref-v1\0' + ref).slice(0, 31)
const hashOption = (set: LibraryOptionSet, key: string) =>
  sha256Hex(set.setKey + '\0' + key)

export function wordingOptions(
  identity: LibraryIdentity,
  wordingKeys: readonly string[],
): LibraryOptionSet {
  const keys = [...new Set(wordingKeys)].sort()
  const exact =
    identity.layer === 'builtin'
      ? [identity.catalogue]
      : [identity.templateId, identity.revisionId]
  const digest = sha256Hex(JSON.stringify([identity.revision, exact, keys]))
  return { setKey: family(identity.layer, identity.ref) + digest.slice(0, 32), keys }
}

export function frameOptions(
  versions: Readonly<{ account: number; property: number }>,
  scenario: ReplyScenario,
  language: string,
  field: 'closing' | 'signOff' | 'contactSentence' | 'emoji',
  count: number,
): LibraryOptionSet {
  const keys = Array.from({ length: count }, (_, index) => String(index))
  const digest = sha256Hex(
    JSON.stringify([
      'library-frame-v1',
      versions.account,
      versions.property,
      scenario,
      language,
      field,
      keys,
    ]),
  )
  return { setKey: FRAME + digest.slice(1), keys }
}

/** Keys come only from the caller's current eligible set. No source or timing read. */
export async function findLibraryOrder(
  db: Pick<Database, 'select'>,
  input: Scope & { set: LibraryOptionSet },
): Promise<string[]> {
  const { set } = input
  if (set.keys.length < 2) return []
  const [row] = await db
    .select({ order: rotation.orderedKeys })
    .from(rotation)
    .where(
      and(
        eq(rotation.organizationId, input.organizationId),
        eq(rotation.propertyId, input.propertyId),
        eq(rotation.setKey, set.setKey),
      ),
    )
    .limit(1)
  if (!row) return []
  const live = new Map(set.keys.map((key) => [hashOption(set, key), key]))
  return row.order.flatMap((key) => live.get(key) ?? [])
}

/**
 * Only the winning publication transition may supply current choices. Expired
 * selections and duplicate observations supply none. The unique index also
 * serialises concurrent first uses. Consistent key order prevents lock inversion.
 * This boundary is deliberately separate from preview, draft and provider use.
 */
export async function advanceLibraryRotation(
  tx: Tx,
  scope: Scope,
  choices: readonly RotationChoice[] | null,
) {
  const current = new Map<string, RotationChoice>()
  for (const choice of choices ?? []) {
    const { set, option } = choice
    if (set.keys.length < 2 || set.keys.length > 256 || !set.keys.includes(option))
      continue
    if (current.has(set.setKey)) throw Error('Multiple choices for one publication order')
    current.set(set.setKey, choice)
  }
  for (const setKey of [...current.keys()].sort()) {
    const choice = current.get(setKey)
    if (!choice) continue
    const next = hashOption(choice.set, choice.option)
    await tx
      .insert(rotation)
      .values({
        organizationId: scope.organizationId,
        propertyId: scope.propertyId,
        setKey,
        orderedKeys: [next],
      })
      .onConflictDoUpdate({
        target: [rotation.organizationId, rotation.propertyId, rotation.setKey],
        set: {
          orderedKeys: sql`array_append(array_remove(${rotation.orderedKeys}, ${next}::text), ${next}::text)`,
        },
      })
  }
}

function owner(input: ChangedScope) {
  return and(
    eq(rotation.organizationId, input.organizationId),
    input.scope === 'property' ? eq(rotation.propertyId, input.propertyId) : undefined,
  )
}

export async function pruneTemplateOrders(
  tx: Tx,
  input: ChangedScope & { ref: ReplyLibraryRef },
) {
  // An account edit never retires a property's own override.
  await tx
    .delete(rotation)
    .where(
      and(
        owner(input),
        or(
          like(rotation.setKey, family('builtin', input.ref) + '%'),
          like(rotation.setKey, family('account', input.ref) + '%'),
          input.scope === 'property'
            ? like(rotation.setKey, family('property', input.ref) + '%')
            : undefined,
        ),
      ),
    )
}

export async function pruneFrameOrders(tx: Tx, input: ChangedScope) {
  await tx.delete(rotation).where(and(owner(input), like(rotation.setKey, FRAME + '%')))
}
