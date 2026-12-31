import { act, createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import {
  PortalLinkIssuanceProvider,
  usePortalLinkIssuance,
  type PortalLinkIssuance,
} from './portal-link-issuance'

const link = {
  version: 2,
  portalRevision: 20,
  publicUrl: 'qr',
  publicUrls: { direct: 'link', qr: 'qr', nfc: 'nfc' },
}

describe('the link shared by the workspace header and Share', () => {
  const root = setupHookRoot()
  let header: PortalLinkIssuance
  let share: PortalLinkIssuance

  function Header() {
    header = usePortalLinkIssuance()
    return null
  }
  function Share() {
    share = usePortalLinkIssuance()
    return null
  }
  const read = (version: number | null, onShare = true, portalRevision = 10) =>
    root.render(
      createElement(PortalLinkIssuanceProvider, {
        tokenStatus: { hasActiveToken: version !== null, version, portalRevision },
        children: [
          createElement(Header, { key: 'header' }),
          onShare && createElement(Share, { key: 'share' }),
        ],
      }),
    )

  it('drops a stopped code even if the first read after issuance missed it', async () => {
    await read(1)
    await act(async () => share.onLinkIssued(link))
    await read(null, true, 19)
    expect(header.issuedLink?.publicUrls).toEqual(link.publicUrls)
    await read(null, false, 21)
    expect(header.issuedLink).toBeNull()
    await read(null, true, 21)
    expect(share.issuedLink).toBeNull()
  })

  it('applies a local stop only to the stopped version, even across tabs', async () => {
    await read(2)
    await act(async () => share.onLinksRevoked())
    await read(2)
    expect(share.linksRevoked).toBe(true)
    await read(null)
    expect(header.linksRevoked).toBe(true)
    await read(3)
    expect(header.linksRevoked).toBe(false)
    expect(share.linksRevoked).toBe(false)
    expect(share.issuedLink).toBeNull()
  })

  it('keeps an issued link until a read catches up, then drops it when another tab stops the code', async () => {
    await read(null)
    await act(async () => share.onLinkIssued(link))
    expect(share.issuedLink?.publicUrls).toEqual(link.publicUrls)
    await read(1)
    expect(header.issuedLink?.publicUrls).toEqual(link.publicUrls)
    await read(2, false, 20)
    expect(header.issuedLink?.publicUrls).toEqual(link.publicUrls)
    await read(null, true, 19)
    expect(share.issuedLink?.publicUrls).toEqual(link.publicUrls)
    await read(null, true, 21)
    expect(header.issuedLink).toBeNull()
    expect(share.issuedLink).toBeNull()
    expect(share.linksRevoked).toBe(false)

    await act(async () => share.onLinkIssued({ ...link, version: 3, portalRevision: 22 }))
    expect(share.issuedLink?.version).toBe(3)
  })

  it('forgets a superseded link even if a later read has no version', async () => {
    await read(1)
    await act(async () => share.onLinkIssued(link))
    await read(3)
    expect(share.issuedLink).toBeNull()
    await read(null)
    expect(header.issuedLink).toBeNull()
  })
})
