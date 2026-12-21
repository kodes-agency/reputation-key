import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { createDatabase } from '#/shared/db'
import { getPool } from '#/shared/db/pool'
import { dropTestDatabase } from '#/shared/testing/drop-test-database'
import { ensureTestDatabase } from '#/shared/testing/test-db-setup'
import {
  acquireTestLease,
  validateTestDatabaseUrl,
  type TestLease,
} from '#/shared/testing/test-environment-lease'
import { assertReplyStageIndexes } from '../execution/reply-stage-indexes.server'
import { scenario } from './draft-channels.test-fixtures'

/**
 * Follow-up requests need real committed changes. A rollback-only fixture
 * keeps adoption invisible to the next classifier and holds the grant locks.
 * Use a freshly migrated database isolated from the other suites.
 */
export function committedDrafts() {
  const target = new URL(getEnv().DATABASE_URL)
  const name = target.pathname.slice(1, 21) + '_draft_' + randomUUID().replaceAll('-', '')
  target.pathname = '/' + name
  const url = target.toString()
  validateTestDatabaseUrl(url)
  let lease: TestLease | undefined
  let replica: TestLease | undefined
  beforeAll(async () => {
    await ensureTestDatabase(url)
    lease = await acquireTestLease(url, 5)
    replica = await acquireTestLease(url, 3)
    const db = createDatabase(lease.pool)
    await assertReplyStageIndexes(db)
  }, 90_000)
  afterAll(async () => {
    await replica?.release()
    await lease?.release()
    await dropTestDatabase(getPool(), name)
  }, 30_000)
  return (answers?: unknown[], review?: Parameters<typeof scenario>[1]) => {
    if (!lease || !replica) throw Error('Missing test database')
    return scenario(answers, review, {
      pool: lease.pool,
      replica: createDatabase(replica.pool),
    })
  }
}
