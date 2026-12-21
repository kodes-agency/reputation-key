import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import type { Tx } from '#/shared/outbox/commit'
import type { AiAdmissionDescriptorV1 } from '#/shared/ai-gateway/ai-internal-transport-contract'
import type { ReplyStageRequest } from '#/shared/ai-gateway/ai-gateway-transport-contract'

type Descriptor = Extract<
  AiAdmissionDescriptorV1,
  { subjectKind: 'property'; route: 'reply-suggestion' }
>
type Check = (tx: Tx) => Promise<boolean>
type Active = {
  check?: Check
  canSend?: () => boolean
  request?: Pick<
    ReplyStageRequest,
    | 'operationId'
    | 'permitId'
    | 'actorId'
    | 'internalSubjectId'
    | 'organizationId'
    | 'propertyId'
    | 'binding'
  >
}
const active = new AsyncLocalStorage<Active>()

/** Only while a live producer invokes its in-process gateway. A later
 * continuation or a different process cannot borrow this authority. */
export async function withinDraftAttempt<T>(
  request: ReplyStageRequest,
  check: Check,
  canSend: () => boolean,
  send: () => Promise<T>,
) {
  const {
    operationId,
    permitId,
    actorId,
    internalSubjectId,
    organizationId,
    propertyId,
    binding,
  } = request
  const lease: Active = {
    check,
    canSend,
    request: {
      operationId,
      permitId,
      actorId,
      internalSubjectId,
      organizationId,
      propertyId,
      binding,
    },
  }
  try {
    return await active.run(lease, send)
  } finally {
    lease.check = undefined
    lease.canSend = undefined
    lease.request = undefined
  }
}

export async function currentDraftAttempt(tx: Tx, descriptor: Descriptor) {
  const lease = active.getStore()
  const expected = lease?.request
  if (!expected || !lease?.check) return false
  const {
    operationId,
    permitId,
    actorId,
    internalSubjectId,
    organizationId,
    propertyId,
    binding,
  } = descriptor
  if (
    !isDeepStrictEqual(expected, {
      operationId,
      permitId,
      actorId,
      internalSubjectId,
      organizationId,
      propertyId,
      binding,
    }) ||
    !lease.canSend?.() ||
    !(await lease.check(tx))
  )
    return false
  // Admission repeats the timed access check after the budget wait.
  // Subscriber interest can change even without a database write.
  return () => lease.request === expected && lease.canSend?.() === true
}
