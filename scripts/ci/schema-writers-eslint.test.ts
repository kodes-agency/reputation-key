import { RuleTester } from 'oxlint/plugins-dev'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, it } from 'vitest'
const { default: schemaWriters } = await import(
  pathToFileURL(resolve('eslint-rules/schema-writers.mjs')).href
)
const { default: sourcePolicy } = await import(
  pathToFileURL(resolve('eslint-rules/source-policy.mjs')).href
)

RuleTester.describe = describe
RuleTester.it = it

const outsider = 'src/contexts/identity/infrastructure/some-store.ts'
const replyOwner = 'src/contexts/reputation/replies/store.server.ts'
const notOwner = [{ messageId: 'notOwner' }]

describe('schema writer ownership lint rule', () => {
  new RuleTester().run('owner', schemaWriters.rules.owner, {
    valid: [
      { code: 'await tx.update(replies).set({ body })', filename: replyOwner },
      {
        code: 'await db.insert(auditEvents).values(row)',
        filename: 'src/contexts/feed/audit/write.ts',
      },
      {
        code: 'await db.update(notifications).set(x)',
        filename: 'src/contexts/feed/notify/w.ts',
      },
      { code: 'await db.select().from(replies)', filename: outsider },
      { code: 'await db.execute(sql`SELECT 1 FROM replies`)', filename: outsider },
      { code: 'await db.update(properties).set(x)', filename: outsider },
    ],
    invalid: [
      ...[
        'await tx.update(replies).set({ body })',
        'await db.insert(replyPublicationAttempts).values(row)',
        'await db.delete(schema.replyPublicationAuthorizations).where(x)',
        "await db.execute(sql`UPDATE replies SET body = ''`)",
        'await db.execute(sql`DELETE FROM reply_publication_attempts WHERE x`)',
        'await db.execute(sql`INSERT INTO "replies" (id) VALUES (1)`)',
      ].map((code) => ({ code, filename: outsider, errors: notOwner })),
      // A second writer of a Feed table.
      {
        code: 'await db.insert(auditEvents).values(row)',
        filename: 'src/contexts/reputation/x.ts',
        errors: notOwner,
      },
      {
        code: 'await db.update(notifications).set(x)',
        filename: 'src/contexts/reputation/inbox/x.ts',
        errors: notOwner,
      },
    ],
  })
})

describe('browser entries stay out of server modules', () => {
  const browserEntries = ['src/client.tsx', 'src/instrument.client.ts']
  new RuleTester().run('browser-server', sourcePolicy.rules['browser-server'], {
    valid: browserEntries.map((filename) => ({
      code: "import { rememberRecordedError } from '#/shared/observability/recorded-browser-errors'",
      filename,
    })),
    invalid: browserEntries.map((filename) => ({
      code: "import { sign } from '#/shared/db/pool.server'",
      filename,
      errors: [{ messageId: 'serverOnly' }],
    })),
  })
})
