import { describe, expect, it, vi } from 'vitest'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { ReviewSetUnavailable } from '#/contexts/reputation/inbox/ui/page/inbox-search-schema'
import { inboxFns } from './-inbox-fns'

const read = vi.hoisted(() => vi.fn())
vi.mock('#/contexts/ai/server/guest-voice-details', () => ({
  getGuestVoiceInboxFn: read,
}))

describe('matching reviews route', () => {
  const voice = {
    range: '30d',
    detail: 'topic:facilities_equipment',
    revision: 'a'.repeat(64),
    startLocalDate: '2026-07-22',
    endLocalDate: '2026-08-20',
  } as const
  const open = () => inboxFns.getMatchingReviews!('property', voice, undefined)

  it('refuses an invalid target without opening a normal queue', async () => {
    await expect(
      inboxFns.getMatchingReviews!(
        'property',
        { ...voice, detail: 'topic:unknown' },
        undefined,
      ),
    ).rejects.toBeInstanceOf(ReviewSetUnavailable)
    expect(read).not.toHaveBeenCalled()
  })

  it('preserves a refusal so the Inbox can retire all affected reads', async () => {
    const refusal = new ServerFunctionError('AiError', 'Denied', 'forbidden', 403)
    read.mockRejectedValueOnce(refusal)
    await expect(open()).rejects.toBe(refusal)
  })

  it('withdraws a stale set without treating it as access loss', async () => {
    read.mockResolvedValueOnce(null)
    await expect(open()).rejects.toBeInstanceOf(ReviewSetUnavailable)
  })

  it('keeps transport failures retryable', async () => {
    const offline = new Error('Offline')
    read.mockRejectedValueOnce(offline)
    await expect(open()).rejects.toBe(offline)
  })
})
