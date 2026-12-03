import type { Tx } from '#/shared/outbox/commit'
import type { ReviewOpenTransaction } from './open-transaction.port.server'

/**
 * Hand the open transaction to an authority callback as an opaque handle. The
 * handle is branded by design and only this module crosses the brand, so both
 * functions cast through `unknown` on purpose. Listed in DOUBLE_CAST_BOUNDARIES in eslint.config.js.
 */
export const lendReviewTransaction = (tx: Tx): ReviewOpenTransaction =>
  tx as unknown as ReviewOpenTransaction

/** Recover the transaction a Review authority lent out. */
export const borrowReviewTransaction = (handle: ReviewOpenTransaction): Tx =>
  handle as unknown as Tx
