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

  it('keeps the town and drops the street and the country in a postal-first address', () => {
    expect(areaTermsFromAddress('Rue de Rivoli, 75001 Paris, France')).toEqual([
      'paris',
      '75001',
    ])
    expect(areaTermsFromAddress('Calle Mayor 5, 28013 Madrid, Spain')).toEqual([
      'madrid',
      '28013',
    ])
    expect(areaTermsFromAddress('Hauptstrasse 5, 10115 Berlin, Germany')).toEqual([
      'berlin',
      '10115',
    ])
  })

  it('reads the post town beside a UK postcode', () => {
    expect(areaTermsFromAddress('1 High St, Bath BA1 1AA, UK')).toEqual([
      'bath',
      'ba1 1aa',
    ])
  })

  it('does not add the country after a US zip', () => {
    expect(areaTermsFromAddress('12 Harbor Rd, Port Ellis, ME 04107, USA')).toEqual([
      'port ellis',
      '04107',
    ])
  })

  it('keeps a region written in full beside its zip, and the town before it', () => {
    expect(areaTermsFromAddress('9 Quay Lane, Bramwell, Oregon 97365')).toEqual([
      'bramwell',
      'oregon',
      '97365',
    ])
  })

  it('drops a street whose number has four digits', () => {
    expect(areaTermsFromAddress('1234 Main St, Port Ellis, ME 04107')).toEqual([
      'port ellis',
      '04107',
    ])
  })

  it('drops a trailing USA when there is no postal code', () => {
    expect(areaTermsFromAddress('12 Harbor Rd, Port Ellis, USA')).toEqual(['port ellis'])
  })
})
