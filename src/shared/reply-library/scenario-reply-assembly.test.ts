import { describe, expect, it } from 'vitest'
import { assembleWriterReply } from './scenario-reply'

describe('gratitude across a checked body and its local closing', () => {
  it.each([
    [
      'We really appreciate the five stars and your support.',
      'We appreciate your support.',
    ],
    [
      'The five stars made our day. Thank you for your time.',
      'We appreciate your support.',
    ],
    ['We’re grateful you took a moment to rate us.', 'Thank you for your time.'],
    ['Agradecemos mucho las cinco estrellas y su apoyo.', 'Agradecemos su apoyo.'],
    [
      'Las cinco estrellas nos alegraron el día. ¡Gracias por calificarnos!',
      'Gracias por su tiempo.',
    ],
    ['Много ценим петте звезди и подкрепата Ви.', 'Благодарим Ви за подкрепата.'],
    [
      'Радваме се на четирите звезди и Ви благодарим за оценката.',
      'Благодарим Ви за отделеното време.',
    ],
  ])('does not thank twice after %s', (body, closing) => {
    const parts = {
      greeting: null,
      signature: 'Juniper House',
      contact: null,
      emoji: null,
      closing,
    }
    const result = assembleWriterReply(body, parts)
    expect(result.parts).toEqual({ ...parts, closing: null })
    expect(result.text).toBe(body + '\n\nJuniper House')
    expect(result.range).toEqual({ start: 0, end: Array.from(body).length })
  })

  it('keeps a distinct closing after thanks and gratitude addressed to a different subject', () => {
    for (const [body, closing] of [
      ['We appreciate your kind words.', 'We hope to see you again.'],
      [
        'We appreciate your kind words.',
        'We hope to see you again. Thanks for your time.',
      ],
      ['We’re glad you appreciated the visit.', 'We appreciate your support.'],
      ['Nos complace que le haya gustado el paseo.', 'Agradecemos su apoyo.'],
      ['Благодарим Ви за оценката.', 'До нови срещи.'],
    ] as const) {
      expect(
        assembleWriterReply(body, {
          greeting: null,
          signature: null,
          contact: null,
          emoji: null,
          closing,
        }).parts.closing,
      ).toBe(closing)
    }
  })
})
