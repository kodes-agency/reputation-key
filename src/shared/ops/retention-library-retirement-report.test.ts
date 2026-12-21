import { describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import {
  formatReplyLibraryRetirementReport,
  readReplyLibraryRetirementReport,
} from './retention-library-retirement-report'

const ROW = {
  remaining: 4,
  malformed: 1,
  held: 1,
  orphaned: 1,
  active_dependencies: 2,
  voice_only: 3,
}

describe('reply library retirement report', () => {
  it('counts in one READ ONLY transaction and touches nothing else', async () => {
    const execute = vi.fn(async () => ({ rows: [ROW] }))
    const transaction = vi.fn(
      async (work: (tx: unknown) => Promise<unknown>, _config?: unknown) =>
        work({ execute }),
    )

    const report = await readReplyLibraryRetirementReport({
      transaction,
    } as unknown as Pick<Database, 'transaction'>)

    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      accessMode: 'read only',
    })
    expect(execute).toHaveBeenCalledOnce()
    expect(report).toEqual({
      remaining: 4,
      malformed: 1,
      held: 1,
      orphaned: 1,
      activeDependencies: 2,
      voiceOnly: 3,
    })
  })

  it('prints content-free counts that say they are not evidence', () => {
    expect(
      formatReplyLibraryRetirementReport({
        remaining: 0,
        malformed: 0,
        held: 0,
        orphaned: 0,
        activeDependencies: 0,
        voiceOnly: 5,
      }),
    ).toBe(
      'reply library links (read-only, not retirement evidence): remaining=0 malformed=0 held=0 orphaned=0 active_dependencies=0 voice_only=5',
    )
  })
})
