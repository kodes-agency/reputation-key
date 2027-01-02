// "In short" sentences: the approved templates around a label pass; a planted word,
// another number or a missing label does not. A manager's name is read as a label.
import { describe, expect, it } from 'vitest'
import type { GuestVoiceDisplayLabel } from './contracts'
import {
  GUEST_VOICE_SENTENCE_WORDS,
  isApprovedGuestVoiceSentence,
} from './guest-voice-sentences.contracts'

const BATHROOM: GuestVoiceDisplayLabel = { text: 'Bathroom', source: 'automatic' }
const NUMBERS = [4, 20]

describe('isApprovedGuestVoiceSentence', () => {
  it.each([
    'Bathroom is the top problem: 4 of 20 assessed reviews.',
    'Bathroom is what customers praise most: 4 of 20 assessed reviews.',
    'Bathroom complaints are rising: 4 of 20 assessed reviews now, more often than in the 12 months before.',
    'Bathroom complaints are falling: 4 of 20 assessed reviews now, less often than in the 12 months before.',
    'Praise for Bathroom is rising: 4 of 20 assessed reviews now, more often than in the 12 months before.',
    'Praise for Bathroom is falling: 4 of 20 assessed reviews now, less often than in the 12 months before.',
  ])('approves "%s"', (text) => {
    expect(isApprovedGuestVoiceSentence(text, BATHROOM, NUMBERS)).toBe(true)
  })

  it('reads a manager’s name as the label, whatever its words', () => {
    const manager: GuestVoiceDisplayLabel = {
      text: 'Pool bar & terrace (east)',
      source: 'manager',
    }
    const text = 'Pool bar & terrace (east) is the top problem: 4 of 20 assessed reviews.'
    expect(isApprovedGuestVoiceSentence(text, manager, NUMBERS)).toBe(true)
  })

  it.each([
    [
      'a word no template uses',
      'Bathroom is the top problem: 4 of 20 assessed reviews, all mouldy.',
    ],
    [
      'a number the card does not state',
      'Bathroom is the top problem: 5 of 20 assessed reviews.',
    ],
    ['another label', 'Kitchen is the top problem: 4 of 20 assessed reviews.'],
    [
      'the label’s words twice',
      'Bathroom is the top problem: 4 of 20 assessed reviews. Bathroom.',
    ],
  ])('refuses %s', (_name, text) => {
    expect(isApprovedGuestVoiceSentence(text, BATHROOM, NUMBERS)).toBe(false)
  })

  it('takes any number when none are given, but never another word', () => {
    expect([
      isApprovedGuestVoiceSentence(
        'Bathroom is the top problem: 9 of 99 assessed reviews.',
        BATHROOM,
      ),
      isApprovedGuestVoiceSentence('The top problem is the bathroom.'),
      isApprovedGuestVoiceSentence('The top problem.'),
    ]).toEqual([true, false, true])
  })

  it('holds only the words the templates use, lower-cased', () => {
    const words = [...GUEST_VOICE_SENTENCE_WORDS]
    expect(words.every((word) => word === word.toLowerCase())).toBe(true)
    expect(words).not.toContain('mouldy')
    expect(words).toHaveLength(24)
  })
})
