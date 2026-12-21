import { sha256Hex } from '../domain/sha256'

export type ReplyRotationUsage = Readonly<{
  key: string
  usedAtEpochMillis: number
}>

type Keyed = Readonly<{ key: string }>

function optionKey(option: string | Keyed): string {
  return typeof option === 'string' ? option : option.key
}

function seededTieBreak(seed: string, left: string, right: string): number {
  return sha256Hex(`${seed}\0${left}`).localeCompare(sha256Hex(`${seed}\0${right}`))
}

/**
 * Unused first, then the smallest recorded use, then the seeded tie-break. A use can be
 * a publication time or a relative rank: callers must never mix the two in one map.
 */
function byLeastRecentUse(
  lastUse: ReadonlyMap<string, number>,
  seed: string,
): (left: string, right: string) => number {
  return (left, right) => {
    const leftUsed = lastUse.get(left)
    const rightUsed = lastUse.get(right)
    if (leftUsed === undefined && rightUsed !== undefined) return -1
    if (leftUsed !== undefined && rightUsed === undefined) return 1
    if (leftUsed !== rightUsed) return (leftUsed ?? 0) - (rightUsed ?? 0)
    return seededTieBreak(seed, left, right)
  }
}

function latestUseByKey(usage: readonly ReplyRotationUsage[]): Map<string, number> {
  const latest = new Map<string, number>()
  for (const item of usage) {
    latest.set(
      item.key,
      Math.max(latest.get(item.key) ?? -Infinity, item.usedAtEpochMillis),
    )
  }
  return latest
}

/** Unused first, then least recently published, with a stable seed/key tie-break. */
export function pickLeastRecentlyUsed<Option extends string | Keyed>(
  options: readonly Option[],
  usage: readonly ReplyRotationUsage[],
  tieBreakSeed: string,
): Option | null {
  const compare = byLeastRecentUse(latestUseByKey(usage), tieBreakSeed)
  return (
    [...options].sort((left, right) => compare(optionKey(left), optionKey(right)))[0] ??
    null
  )
}

function orderIndexes(
  count: number,
  usage: readonly ReplyRotationUsage[],
  seed: string,
): number[] {
  const compare = byLeastRecentUse(latestUseByKey(usage), seed)
  return Array.from({ length: count }, (_, index) => String(index))
    .sort(compare)
    .map(Number)
}

/** Every index below `count`, least recently used first, with the same seeded tie-break. */
export function orderOptions(
  count: number,
  usage: readonly ReplyRotationUsage[],
  seed: string,
): number[] {
  return orderIndexes(count, usage, seed)
}

/**
 * Opening variations for one draft, by time of use within the property. The same seed
 * and use give the same order; a fresh seed need not start at variation zero; the most
 * recently used opening comes last while another remains. Use keys are decimal indexes.
 */
export function orderOpenings(
  count: number,
  usage: readonly ReplyRotationUsage[],
  seed: string,
): number[] {
  if (!Number.isSafeInteger(count) || count <= 0) return []
  return orderIndexes(count, usage, seed)
}

/**
 * Library wording keys by relative rank, not time. `oldestFirst` is the stored order
 * of used keys, oldest use first; a key listed twice counts at its later position.
 * Excluded keys and ranked keys no longer offered are dropped before ordering. Unused
 * keys come first with the seeded tie-break, so the most recently used key comes last
 * while another remains. An empty result means no eligible option.
 */
export function orderLibraryOptions(
  keys: readonly string[],
  oldestFirst: readonly string[],
  seed: string,
  excluded: readonly string[] = [],
): string[] {
  const refused = new Set(excluded)
  const eligible = [...new Set(keys)].filter((key) => !refused.has(key))
  const rank = new Map<string, number>()
  oldestFirst.forEach((key, position) => rank.set(key, position))
  return eligible.sort(byLeastRecentUse(rank, seed))
}
