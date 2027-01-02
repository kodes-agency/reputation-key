// The app's runtime and PostgreSQL each carry their own timezone names, and a
// query that reads a stored zone PostgreSQL does not know fails as a whole. The
// server CI runs is a Debian image, which ships without the oldest names.

import { afterAll, expect, it } from 'vitest'
import { VALID_TIMEZONES } from '#/shared/domain/timezones'
import { closePool, getPool } from './pool'

afterAll(closePool)

it('knows every timezone the app offers and stores', async () => {
  const known = await getPool().query<{ name: string }>(
    'SELECT name FROM pg_timezone_names',
  )
  const names = new Set(known.rows.map((row) => row.name))

  expect(VALID_TIMEZONES.filter((timezone) => !names.has(timezone))).toEqual([])
})
