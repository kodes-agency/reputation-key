// The address for websites, emails and messages (ADR 0069). The QR address counts
// a visit as a scan, so it is never turned into the public one: the server sends
// the public one as its own field.

import { describe, expect, it } from 'vitest'
import { currentIssuedLink, directAddressOf } from './portal-share-state'

describe('currentIssuedLink', () => {
  const link = {
    publicUrl: 'qr',
    publicUrls: { qr: 'qr', direct: 'link', nfc: 'nfc' },
    version: 2,
  }
  const missing = { hasActiveToken: false, version: null }
  const live = { hasActiveToken: true, version: 2 }
  it('holds a new code through a lagging detail read', () => {
    expect(currentIssuedLink(link, missing, false)).toBe(link)
    expect(currentIssuedLink(link, { ...live, version: 1 }, false)).toBe(link)
    const confirmed = currentIssuedLink(link, live, false)
    expect(confirmed).toMatchObject(link)
    expect(currentIssuedLink(confirmed, missing, false)).toBeNull()
  })
  it('drops all three addresses when the code was replaced or stopped', () => {
    expect(currentIssuedLink(link, { ...live, version: 3 }, false)).toBeNull()
    expect(currentIssuedLink(link, live, true)).toBeNull()
    expect(currentIssuedLink({ ...link, revealed: true }, missing, false)).toBeNull()
  })
})

describe('directAddressOf', () => {
  it('is the server direct address, never worked out from the short print address', () => {
    // The print code stands for the marker, so a visit through the short address
    // is counted as a scan; the long address with no marker is the only one a
    // website may carry.
    expect(
      directAddressOf({
        publicUrls: { direct: 'https://portal.example.com/p/9f3c' },
      }),
    ).toBe('https://portal.example.com/p/9f3c')
  })

  it('is nothing before any address is held', () => {
    expect(directAddressOf(null)).toBeNull()
  })
})
