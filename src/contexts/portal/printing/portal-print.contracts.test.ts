import { describe, expect, it } from 'vitest'
import { downloadPortalPrintInputSchema } from './portal-print.contracts'

const valid = {
  portalId: 'p-1',
  piece: 'tent',
  orientation: 'wide',
  look: 'paper',
  printer: 'my_printer',
  quantity: 8,
  languages: ['en', 'es'],
  callToAction: 'how_did_we_do',
}

const parse = (extra: object) =>
  downloadPortalPrintInputSchema.safeParse({ ...valid, ...extra })

describe('downloadPortalPrintInputSchema', () => {
  it('accepts a piece in one or two languages', () => {
    expect(parse({}).success).toBe(true)
    expect(parse({ languages: ['bg'] }).success).toBe(true)
  })

  it('identifies both versions of a reviewed print, while accepting earlier clients', () => {
    const reviewedPrint = { liveVersion: 4, codeVersion: 2 }
    expect(parse({ reviewedPrint }).data?.reviewedPrint).toEqual(reviewedPrint)
    expect(parse({}).data?.reviewedPrint).toBeUndefined()
    for (const invalid of [
      { liveVersion: 4 },
      { codeVersion: 2 },
      { ...reviewedPrint, liveVersion: 0 },
      { ...reviewedPrint, codeVersion: 1.5 },
      { ...reviewedPrint, address: 'injected' },
    ]) {
      expect(parse({ reviewedPrint: invalid }).success).toBe(false)
    }
  })

  it('takes every piece, orientation, look and printer the kit names', () => {
    for (const piece of ['counter', 'tent', 'small']) {
      expect(parse({ piece }).success).toBe(true)
    }
    for (const orientation of ['upright', 'wide']) {
      expect(parse({ orientation }).success).toBe(true)
    }
    for (const look of ['paper', 'immersive']) {
      expect(parse({ look }).success).toBe(true)
    }
    for (const printer of ['my_printer', 'print_shop']) {
      expect(parse({ printer }).success).toBe(true)
    }
  })

  it('refuses the words the kit retired', () => {
    expect(parse({ piece: 'table_tent' }).success).toBe(false)
    expect(parse({ orientation: 'portrait' }).success).toBe(false)
    expect(parse({ printer: 'output' }).success).toBe(false)
  })

  it('leaves the paper to the Property’s country unless the request names one', () => {
    expect(parse({}).data?.paper).toBeUndefined()
    expect(parse({ paper: 'a4' }).data?.paper).toBe('a4')
    expect(parse({ paper: 'tabloid' }).success).toBe(false)
  })

  it('keeps the spares off unless the request asks for them', () => {
    expect(parse({}).data?.fillSpares).toBe(false)
    expect(parse({ fillSpares: true }).data?.fillSpares).toBe(true)
  })

  it('takes a whole number of pieces from one up to the most a print makes', () => {
    expect(parse({ quantity: 1 }).success).toBe(true)
    expect(parse({ quantity: 1000 }).success).toBe(true)
    expect(parse({ quantity: 0 }).success).toBe(false)
    expect(parse({ quantity: 1001 }).success).toBe(false)
    expect(parse({ quantity: 2.5 }).success).toBe(false)
  })

  it('takes a count a sheet of one or more', () => {
    expect(parse({ perSheet: 4 }).data?.perSheet).toBe(4)
    expect(parse({ perSheet: 0 }).success).toBe(false)
  })

  it('refuses no language, a third language and the same language twice', () => {
    expect(parse({ languages: [] }).success).toBe(false)
    expect(parse({ languages: ['en', 'es', 'bg'] }).success).toBe(false)
    expect(parse({ languages: ['en', 'en'] }).success).toBe(false)
  })

  it('refuses an empty Portal id and an unknown call to action', () => {
    expect(parse({ portalId: '' }).success).toBe(false)
    expect(parse({ callToAction: 'buy' }).success).toBe(false)
  })

  it('takes every wording of the menu, and the old ids no more', () => {
    for (const callToAction of [
      'how_did_we_do',
      'how_was_visit',
      'how_was_stay',
      'rate_visit',
      'got_30_seconds',
    ]) {
      expect(parse({ callToAction }).success).toBe(true)
    }
    expect(parse({ callToAction: 'rate' }).success).toBe(false)
  })

  it('takes the manager’s own words per language, normalised, an empty sub-line allowed', () => {
    const parsed = parse({
      customWords: { en: { headline: '  Thanks for\nstaying  with us ', subline: '' } },
    })
    expect(parsed.data?.customWords).toEqual({
      en: { headline: 'Thanks for staying with us', subline: '' },
    })
  })

  it('refuses own words with no headline, past 60 characters, with a control character or in a language not printed', () => {
    const own = (headline: string, locale = 'en') => ({
      customWords: { [locale]: { headline, subline: '' } },
    })
    expect(parse(own('   ')).success).toBe(false)
    expect(parse(own('a'.repeat(61))).success).toBe(false)
    expect(parse(own('How\u0000 was it')).success).toBe(false)
    expect(parse(own('Wie war es?', 'de')).success).toBe(false)
  })
})
