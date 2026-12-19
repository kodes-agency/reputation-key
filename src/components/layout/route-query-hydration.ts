import { hashKey, type DehydratedState } from '@tanstack/react-query'
import { aiKeys } from '#/shared/queries/query-keys'

// The Router integration transfers an initial list and then batches of queries
// that resolved during rendering. A pending promise could bypass validation of
// its eventual value, so only completed private reads may cross either boundary.
type Batch = DehydratedState['queries']
type Snapshot = Batch[number]
const [area, feature] = aiKeys.guestVoiceV2Property('')
const hashPrefix = JSON.stringify([area, feature]).slice(0, -1) + ','

function isGuestVoice({ queryKey, queryHash }: Snapshot): boolean {
  return (
    (Array.isArray(queryKey) && queryKey[0] === area && queryKey[1] === feature) ||
    (typeof queryHash === 'string' && queryHash.startsWith(hashPrefix))
  )
}

// Query's metadata may be application-provided. No metadata or other payload
// alongside the validated answer is needed to resume these reads.
const fields = new Set(['dehydratedAt', 'queryHash', 'queryKey', 'state'])
const stateFields = new Set([
  'data',
  'dataUpdateCount',
  'dataUpdatedAt',
  'error',
  'errorUpdateCount',
  'errorUpdatedAt',
  'fetchFailureCount',
  'fetchFailureReason',
  'fetchMeta',
  'isInvalidated',
  'status',
  'fetchStatus',
])

async function checkedBatch(batch: Batch): Promise<Batch> {
  if (!batch.some(isGuestVoice)) return batch
  const { isGuestVoiceCacheEntry } =
    await import('#/contexts/ai/guest-voice/guest-voice-reads.contracts')
  return batch.filter((entry) => {
    if (!isGuestVoice(entry)) return true
    const { queryKey, queryHash, state } = entry
    return (
      Object.keys(entry).every((key) => fields.has(key)) &&
      Number.isSafeInteger(entry.dehydratedAt) &&
      state?.status === 'success' &&
      Object.keys(state).every((key) => stateFields.has(key)) &&
      state.fetchStatus === 'idle' &&
      state.isInvalidated === false &&
      state.error === null &&
      state.fetchFailureReason === null &&
      state.fetchMeta === null &&
      [
        state.dataUpdateCount,
        state.dataUpdatedAt,
        state.errorUpdateCount,
        state.errorUpdatedAt,
        state.fetchFailureCount,
      ].every(Number.isSafeInteger) &&
      Array.isArray(queryKey) &&
      isGuestVoiceCacheEntry(queryKey, state.data) &&
      queryHash === hashKey(queryKey)
    )
  })
}

function isQueryTransfer(value: unknown): value is {
  query: { initial?: Batch; stream?: ReadableStream<Batch> }
} {
  if (typeof value !== 'object' || value === null || !('query' in value)) return false
  const { query } = value
  return (
    typeof query === 'object' &&
    query !== null &&
    (('initial' in query && Array.isArray(query.initial)) ||
      ('stream' in query &&
        typeof query.stream === 'object' &&
        query.stream !== null &&
        'pipeThrough' in query.stream &&
        typeof query.stream.pipeThrough === 'function'))
  )
}

/** Guard the snapshots before server serialization and again before Query's hydrate. */
export async function checkedRouteQueries<T>(value: T): Promise<T> {
  if (!isQueryTransfer(value)) return value
  const { query } = value
  if (Array.isArray(query.initial)) query.initial = await checkedBatch(query.initial)
  if (typeof query.stream?.pipeThrough !== 'function') return value
  query.stream = query.stream.pipeThrough(
    new TransformStream<Batch, Batch>({
      async transform(batch, controller) {
        const checked = await checkedBatch(batch)
        if (checked.length) controller.enqueue(checked)
      },
    }),
  )
  return value
}
