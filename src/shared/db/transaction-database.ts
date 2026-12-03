import type { Database } from '#/shared/db/index'
import type { Tx } from '#/shared/outbox/commit'

/**
 * A transaction handle offered as a `Database`, for the adapters and stores
 * that take one. Drizzle's transaction runs every query the adapters use, with
 * a savepoint for a nested `transaction`; it lacks only `$client`, the pool,
 * which no adapter reaches for. The one place the two types are joined, so a
 * double cast on purpose. Listed in DOUBLE_CAST_BOUNDARIES in eslint.config.js.
 */
export function transactionAsDatabase(tx: Tx): Database {
  return tx as unknown as Database
}
