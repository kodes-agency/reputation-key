import { describe, expect, it } from 'vitest'
import { maxSimilarity, replySimilarity, replySimilarityByPart } from './reply-similarity'

describe('reply similarity', () => {
  it('normalizes punctuation, case, and the greeting first name', () => {
    expect(
      replySimilarity(
        'Hi Maria,\n\nThank you for staying with us. We hope to see you again.',
        'Hello Alex! Thank you for staying with us; we hope to see you again!',
      ),
    ).toBe(1)
  })

  it('uses normalized token trigram Jaccard similarity', () => {
    expect(replySimilarity('one two three four', 'one two three five')).toBeCloseTo(1 / 3)
  })

  it('does not discard the first body word after a name-free greeting', () => {
    expect(
      replySimilarity(
        'Hello,\n\nThank you for staying with us.',
        'Hi Maria,\n\nThank you for staying with us.',
      ),
    ).toBe(1)
  })

  it('returns the maximum without exposing a matching reply', () => {
    expect(
      maxSimilarity('one two three four', ['other words only', 'one two three five']),
    ).toBeCloseTo(1 / 3)
    expect(maxSimilarity('anything', [])).toBe(0)
  })

  it('still scores a two-word text as no match', () => {
    expect(replySimilarity('Thank you', 'Thank you')).toBe(0)
  })
})

function part(body: string, signature = '\n\nThe Harbor Team') {
  return { text: `Hello,\n\n${body}${signature}`, body }
}

describe('replySimilarityByPart', () => {
  it.each([
    ['one word', 'Thanks!', 'thanks'],
    ['two words with different punctuation', 'Thank you!', 'Thank you'],
    ['two words with different case and spacing', 'THANK   you.', 'thank you'],
    [
      'composed and decomposed accents',
      'Muchísimas gracias',
      'Muchísimas gracias'.normalize('NFD'),
    ],
    ['a Bulgarian body', 'Благодарим ви!', 'благодарим ви'],
  ])('scores an identical short body as a match: %s', (_label, candidate, recent) => {
    expect(replySimilarityByPart(part(candidate), [part(recent)]).body).toBe(1)
  })

  it('scores different short bodies as no match', () => {
    expect(replySimilarityByPart(part('Thank you'), [part('Many thanks')]).body).toBe(0)
  })

  it('scores a short body against a longer one as no match', () => {
    expect(
      replySimilarityByPart(part('Thank you'), [part('Thank you for staying with us.')])
        .body,
    ).toBe(0)
  })

  it('uses the three-word measure for longer bodies', () => {
    expect(
      replySimilarityByPart(part('one two three four'), [part('one two three five')])
        .body,
    ).toBeCloseTo(1 / 3)
  })

  it('does not let a shared signature make different bodies similar', () => {
    const signature = '\n\nKind regards,\nAna Ruiz, General Manager'
    const result = replySimilarityByPart(
      part('We are glad you enjoyed the breakfast.', signature),
      [part('The pool was closed for repairs that week.', signature)],
    )

    expect(result.body).toBe(0)
  })

  it('compares the whole text with the existing measure', () => {
    const candidate = part('We hope to see you again soon at the harbor.')
    const recent = part('We hope to see you again soon at the harbor.')

    expect(replySimilarityByPart(candidate, [recent]).text).toBe(
      replySimilarity(candidate.text, recent.text),
    )
  })

  it('returns the highest score for each part separately', () => {
    const result = replySimilarityByPart(part('Thank you'), [
      part('Something else entirely different here', ''),
      part('Thank you!', ''),
    ])

    expect(result.body).toBe(1)
  })

  it.each([
    ['an empty candidate body', '', 'Thank you'],
    ['a punctuation-only candidate body', '!!! …', '...'],
    ['an empty recent body', 'Thank you', ''],
  ])('does not match %s', (_label, candidate, recent) => {
    expect(replySimilarityByPart(part(candidate), [part(recent)]).body).toBe(0)
  })

  it('scores nothing without recent replies', () => {
    expect(replySimilarityByPart(part('Thank you'), [])).toEqual({ text: 0, body: 0 })
  })
})
