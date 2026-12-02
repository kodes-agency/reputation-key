import { describe, expect, it } from 'vitest'
import { areaTermsFromAddress } from './google-search-words-area'

describe('areaTermsFromAddress', () => {
  it('reads the town and postal code from the end, and drops the street and a two-letter region', () => {
    expect(areaTermsFromAddress('12 Harbor Rd, Port Ellis, ME, 04107')).toEqual([
      'port ellis',
      '04107',
    ])
  })

  it('keeps a region written out in full', () => {
    expect(areaTermsFromAddress('Main St, Millbrook, Vermont, 05001')).toEqual([
      'millbrook',
      'vermont',
      '05001',
    ])
  })

  it('splits a region and zip given in one part', () => {
    expect(areaTermsFromAddress('9 Quay Lane, Bramwell, OR 97365')).toEqual([
      'bramwell',
      '97365',
    ])
  })

  it('reads UK and Canadian postal codes', () => {
    expect(areaTermsFromAddress('1 High Street, Oxford, SW1A 1AA')).toEqual([
      'oxford',
      'sw1a 1aa',
    ])
    expect(areaTermsFromAddress('5 Rue Main, Gatineau, QC, K1A 0B1')).toEqual([
      'gatineau',
      'k1a 0b1',
    ])
  })

  it('ignores a street line that holds a number', () => {
    expect(areaTermsFromAddress('12 Harbor Road')).toEqual([])
  })

  it('takes the town when there is no region or postal code', () => {
    expect(areaTermsFromAddress('12 Harbor Road, Port Ellis')).toEqual(['port ellis'])
  })

  it('is empty for no address', () => {
    expect(areaTermsFromAddress(null)).toEqual([])
    expect(areaTermsFromAddress('')).toEqual([])
    expect(areaTermsFromAddress(undefined)).toEqual([])
  })

  it('reads accents like a search is read', () => {
    expect(areaTermsFromAddress('Calle 1, Málaga, Andalucía, 29001')).toEqual([
      'malaga',
      'andalucia',
      '29001',
    ])
  })
})
