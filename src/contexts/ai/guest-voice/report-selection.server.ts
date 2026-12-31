import { createHash } from 'node:crypto'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'
import { MAX_GUEST_VOICE_FACTS_CANDIDATES } from './ai-guest-voice-facts.port.server'

// A key identifies a candidate only inside one finding. The caller still verifies
// the full membership digest, every source revision and both read permissions.
const KEY_BYTES = 8
const INLINE_BYTES = 1_250
const keyFor = (revision: string, id: string) =>
  createHash('sha256').update(revision).update(id).digest().subarray(0, KEY_BYTES)

export type ReportSelectionCache = Readonly<{
  status: string
  get(key: string): Promise<string | null>
  setex(key: string, seconds: number, value: string): Promise<unknown>
}>

/** Leave large selections out of GET URLs. No text or review IDs go into Redis. */
export async function reportSelection(
  revision: string,
  members: readonly { reviewId: string }[],
  cache: ReportSelectionCache | undefined,
) {
  const keys = members
    .map(({ reviewId }) => keyFor(revision, reviewId))
    .sort(Buffer.compare)
  const packed = Buffer.concat(keys).toString('base64url')
  if (keys.length * KEY_BYTES <= INLINE_BYTES) return revision + '~' + packed
  if (cache?.status === 'ready') {
    try {
      // Leave headroom under the 24-hour deletion window after AI withdrawal.
      await cache.setex('voice:reports:' + revision, 23 * 60 * 60, packed)
      return revision + '~saved'
    } catch {
      // The digest alone can still open exactly the live set.
    }
  }
  return revision
}

/** With only a digest, the live open set must still match exactly. */
export async function originalReports(
  revision: string,
  recent: readonly GuestVoiceReview[],
  cache: ReportSelectionCache | undefined,
) {
  const digest = revision.slice(0, 64)
  const suffix = revision.slice(65)
  if (!suffix) return []
  let encoded = suffix
  if (suffix === 'saved') {
    if (cache?.status !== 'ready') return []
    try {
      encoded = (await cache.get('voice:reports:' + digest)) ?? ''
    } catch {
      return []
    }
  }
  const bytes = Buffer.from(encoded, 'base64url')
  if (
    bytes.length % KEY_BYTES ||
    bytes.length > KEY_BYTES * MAX_GUEST_VOICE_FACTS_CANDIDATES
  )
    return []
  const selected = new Set<string>()
  for (let i = 0; i < bytes.length; i += KEY_BYTES)
    selected.add(bytes.toString('hex', i, i + KEY_BYTES))
  return recent
    .filter((r) => selected.has(keyFor(digest, r.reviewId).toString('hex')))
    .map((r) => r.reviewId)
}
