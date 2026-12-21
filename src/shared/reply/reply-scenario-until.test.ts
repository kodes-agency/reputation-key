import { describe, expect, it } from 'vitest'
import { findScenarioCues } from './reply-scenario-cues'

// "Never had X until/before Y" denies only the time before Y, so the guest says
// X happened then. Hostile review 3 (2026-12-19) found times, punctuation and
// synonyms that still read as a plain denial. A time only ends the denial when
// it belongs to a second verb: "we never got sick and ate there until closing".

const serious = (sentence: string) =>
  findScenarioCues(sentence)
    .filter((cue) => cue.kind === 'serious')
    .map((cue) => cue.status)

describe('a denial that only covers the time before', () => {
  it.each([
    'We never had bed bugs until last night.',
    'We never had bed bugs until now.',
    'We had no bed bugs until then.',
    'We never had bed bugs until the last night.',
    'We never got sick till the last day.',
    'Never had food poisoning until the next day.',
    'No bed bugs until the end of our stay.',
    'I never had bed bugs until the night we checked in.',
    'We never had bed bugs until 2 nights in.',
    'I never got sick until the night we ate here.',
    'We never had bed bugs, until we stayed here.',
    'We never had bed bugs - until we stayed here.',
    'We never had bed bugs before we stayed here.',
    'We never had bed bugs before this stay.',
    'We had no roaches before their visit.',
    'Never had bed bugs til this motel.',
    'I never had food poisoning before eating here.',
    'Nunca nos enfermamos hasta el último día.',
    // Hostile review 4: "before" first, and "or" inside what is denied.
    'Before this stay I never had bed bugs.',
    'We never had bed bugs or anything until checkout.',
  ])('keeps "%s" in question', (sentence) => {
    expect(serious(sentence)).toEqual(['uncertain'])
  })

  it('keeps both of "no bed bugs and no mold until the last night" in question', () => {
    expect(serious('No bed bugs and no mold until the last night.')).toEqual([
      'uncertain',
      'uncertain',
    ])
  })

  it.each([
    'We never had bed bugs.',
    'There were no roaches at all.',
    'We never got sick and ate there until closing.',
    'No food poisoning at all and we ate there until the last night.',
    'Nunca nos enfermamos y comimos ahí hasta el último día.',
    'No bed bugs, and we checked in before noon.',
  ])('still reads "%s" as a denial', (sentence) => {
    expect(serious(sentence)).toEqual(['negated'])
  })

  it.each([
    ['Never had bed bugs in 20 years of travel...', 'until this motel.'],
    ['Never had bed bugs in 20 years of travel!!', 'Until this motel.'],
  ])('reads "%s" with a next sentence "%s" in question', (sentence, next) => {
    expect(
      findScenarioCues(sentence, { next })
        .filter((cue) => cue.kind === 'serious')
        .map((cue) => cue.status),
    ).toEqual(['uncertain'])
  })
})

// Re-attack of review 4 (2026-12-19): "until" a few words into the next
// sentence still questions the denial; a closer does not.
describe('a next sentence with "until" among its first words', () => {
  const nextCues = (sentence: string, next: string) =>
    findScenarioCues(sentence, { next })
      .filter((cue) => cue.kind === 'serious')
      .map((cue) => cue.status)

  it.each([
    'Everything was fine until the third night.',
    'Well, not until this stay.',
    'At least not until this motel.',
    'That is, until this stay.',
  ])('questions "No bed bugs." before "%s"', (next) => {
    expect(nextCues('No bed bugs.', next)).toEqual(['uncertain'])
  })

  it.each([
    'Until next time!',
    'Until our next stay, thank you.',
    'Before long we will be back.',
  ])('keeps "No mold." a denial before "%s"', (next) => {
    expect(nextCues('No mold.', next)).toEqual(['negated'])
  })
})
