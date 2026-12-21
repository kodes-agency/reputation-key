import { describe, expect, it, vi } from 'vitest'
import { redactReplyInput } from './reply-input-redaction'

// The reply-input profile pins the shared redaction family it builds on. A change
// to that family must be reviewed for these operations before they run again, so
// a drifted dependency refuses every request rather than redacting under it.
vi.mock('./ai-deterministic-redactor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ai-deterministic-redactor')>()),
  AI_REDACTION_PROFILE_DIGEST: '0'.repeat(64),
}))

describe('redactReplyInput dependency pins', () => {
  it('refuses when the shared redactor profile is not the reviewed one', () => {
    expect(
      redactReplyInput({
        text: 'Lovely stay.',
        countryCode: 'US',
        languageCode: 'en-Latn-US',
        identities: [],
      }),
    ).toEqual({ status: 'blocked', reason: 'profile_mismatch' })
  })
})
