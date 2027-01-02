import { describe, expect, it } from 'vitest'
import { GOOGLE_REPLY_COMMENT_MAX_BYTES } from '#/shared/google-provider-control/reply-comment'
import { replyTextProblem } from './reply-text-problem'

describe('why Google would refuse the words of a reply', () => {
  it('says nothing about an empty box or a reply that can be sent', () => {
    expect(replyTextProblem('  ')).toBeNull()
    expect(replyTextProblem('Thank you for your visit.')).toBeNull()
  })

  it('asks for a shorter reply over the limit', () => {
    expect(replyTextProblem('a'.repeat(GOOGLE_REPLY_COMMENT_MAX_BYTES))).toBeNull()
    expect(replyTextProblem('a'.repeat(GOOGLE_REPLY_COMMENT_MAX_BYTES + 1))).toBe(
      'Shorten the reply before sending.',
    )
  })

  it('asks to remove a character that cannot be sent', () => {
    const reason = 'Remove the unsupported character before sending.'
    expect(replyTextProblem('Thank you\u0007')).toBe(reason)
    expect(replyTextProblem('Thank you \ud83d')).toBe(reason)
  })
})
