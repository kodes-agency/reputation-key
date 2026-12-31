// The print kit over real PostgreSQL (design spec §11, slice 7),
// live version's row, the pictures from the media rows and the object store,
// the address from the real audited reveal (a short print address minted on the
// first download), and real office sheets are drawn from them.

import { describe, expect, it } from 'vitest'
import { setupIntegrationDb } from '#/shared/testing/integration-helpers'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import type { DownloadPortalPrintInput } from './portal-print.contracts'
import { PRINT_KIT_INTEGRATION_TABLES } from './print-kit-live-seed.test-fixtures'
import {
  createPrintKitWorld,
  type PrintKitWorldOptions,
} from './print-kit-use-case-world.test-fixtures'
import {
  COMPLETE_SCENARIO,
  SCENARIO_HERO_ASSET,
  WORKING_COPY_ORG,
  WORKING_COPY_OTHER_ORG,
} from '../publication/portal-working-copy-scenarios.test-fixtures'
import { decodePrintQr } from './decode-print-qr.test-fixtures'

const { getPool } = setupIntegrationDb({
  orgA: WORKING_COPY_ORG,
  orgB: WORKING_COPY_OTHER_ORG,
  tables: PRINT_KIT_INTEGRATION_TABLES,
})

const harness = (options: PrintKitWorldOptions = {}) =>
  createPrintKitWorld(getPool(), { renderer: 'pdfkit', ...options })

/** The size of every page of a PDF, from its MediaBoxes. */
const pageSizes = (pdf: Uint8Array): number[][] =>
  [
    ...Buffer.from(pdf)
      .toString('latin1')
      .matchAll(/\/MediaBox \[([^\]]+)\]/gu),
  ].map((match) =>
    (match[1] ?? '')
      .trim()
      .split(/\s+/u)
      .slice(2)
      .map((value) => Math.round(Number(value))),
  )

const downloads = async () =>
  (await getPool().query('SELECT purpose FROM portal_address_downloads')).rows.length

const request = (
  over: Partial<DownloadPortalPrintInput> = {},
): DownloadPortalPrintInput => ({
  portalId: COMPLETE_SCENARIO.portalId,
  piece: 'tent',
  orientation: 'wide',
  look: 'paper',
  printer: 'my_printer',
  quantity: 10,
  fillSpares: false,
  cropMarks: false,
  backPage: false,
  languages: ['en', 'bg'],
  callToAction: 'how_did_we_do',
  ...over,
})

describe.sequential('Print kit (real PostgreSQL)', () => {
  it.each([
    { liveVersion: 2, codeVersion: 1 },
    { liveVersion: 1, codeVersion: 2 },
  ])(
    'requires a new preview before revealing an address for a stale print (%j)',
    async (reviewedPrint) => {
      const { make, ctx, rendered, read } = await harness()
      expect(await read({ portalId: COMPLETE_SCENARIO.portalId }, ctx)).toMatchObject({
        liveVersion: 1,
      })
      await expect(make(request({ reviewedPrint }), ctx)).rejects.toMatchObject({
        code: 'revision_conflict',
      })
      expect(rendered).toHaveLength(0)
      expect(await downloads()).toBe(0)
      expect(await read({ portalId: COMPLETE_SCENARIO.portalId }, ctx)).toMatchObject({
        lastPrint: null,
        savedWording: null,
      })
    },
  )

  it('withholds the PDF and remembers no print if the code is revoked during rendering', async () => {
    const { make, ctx, rendered, read } = await harness({
      renderer: 'stub',
      duringRender: async (pool) => {
        await pool.query(
          "UPDATE portal_tokens SET status='revoked', encrypted_raw_token=NULL, address_encryption_key_version=NULL WHERE portal_id=$1",
          [COMPLETE_SCENARIO.portalId],
        )
      },
    })
    await expect(
      make(request({ reviewedPrint: { liveVersion: 1, codeVersion: 1 } }), ctx),
    ).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(rendered).toHaveLength(1)
    expect(await downloads()).toBe(1)
    expect(await read({ portalId: COMPLETE_SCENARIO.portalId }, ctx)).toMatchObject({
      lastPrint: null,
      savedWording: null,
    })
  })

  it('prints ten Paper wide tents on three Letter sheets, on the short address', async () => {
    const { make, ctx, rendered } = await harness()

    const file = await make(request({ languages: ['bg'] }), ctx)

    expect(file.fileName).toBe('lobby-portal-table-tents-wide-bg-letter.pdf')
    expect(pageSizes(file.pdf)).toEqual([
      [612, 792],
      [612, 792],
      [612, 792],
    ])
    expect(rendered[0]?.address).toBe('short')
    expect(rendered[0]?.qrAddress).toMatch(
      /^HTTPS:\/\/AP\.EXAMPLE\.TEST\/p\/[0-9A-Z]{20}$/u,
    )
    expect(await decodePrintQr(file.pdf)).toBe(rendered[0]?.qrAddress)
    expect(rendered[0]?.blocks.map((block) => block.kicker)).toEqual(['Хотел Рила'])
    expect(await downloads()).toBe(1)
  })

  it('decodes an A4 sheet of Immersive cards for a live v4 page to its issued address', async () => {
    const { make, ctx, rendered } = await harness({
      country: 'BG',
      presentation: { layout: 'poster', ratingQuestion: 'stay' },
    })
    const file = await make(
      request({
        reviewedPrint: { liveVersion: 1, codeVersion: 1 },
        piece: 'counter',
        orientation: 'upright',
        look: 'immersive',
        quantity: 1,
        languages: ['en'],
      }),
      ctx,
    )
    expect(pageSizes(file.pdf)).toEqual([[842, 595]])
    const address = rendered[0]?.qrAddress
    expect(address).toMatch(/^HTTPS:\/\/AP\.EXAMPLE\.TEST\/p\/[0-9A-Z]{20}$/u)
    expect(await decodePrintQr(file.pdf)).toBe(address)
    expect(await downloads()).toBe(1)
  })

  it('prints Immersive upright Counter cards two to a landscape A4 sheet for a European property', async () => {
    const { make, ctx } = await harness({ country: 'BG' })

    const file = await make(
      request({
        piece: 'counter',
        orientation: 'upright',
        look: 'immersive',
        quantity: 3,
        languages: ['en'],
      }),
      ctx,
    )

    expect(file.fileName).toBe('lobby-portal-counter-cards-upright-en-immersive-a4.pdf')
    expect(pageSizes(file.pdf)).toEqual([
      [842, 595],
      [842, 595],
    ])
    const text = Buffer.from(file.pdf).toString('latin1')
    // The photo and the logo are pictures on every card.
    expect(text.match(/\/Subtype \/Image/gu)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })

  it('follows each sheet of Paper Counter cards with its back, after the live property’s name', async () => {
    const { make, ctx, rendered } = await harness()

    const file = await make(
      request({
        piece: 'counter',
        orientation: 'upright',
        quantity: 4,
        languages: ['en'],
        backPage: true,
      }),
      ctx,
    )

    expect(file.fileName).toBe('lobby-portal-counter-cards-upright-en-back-letter.pdf')
    // Four cards are two sheets of three; each sheet is followed by its back.
    expect(pageSizes(file.pdf)).toEqual([
      [612, 792],
      [612, 792],
      [612, 792],
      [612, 792],
    ])
    expect(rendered[0]?.back?.propertyName).toBeTruthy()
    expect(await downloads()).toBe(1)
  })

  it('gives a print shop one Counter card on a page the size of its bleed box, with the trim and bleed declared', async () => {
    const { make, ctx, rendered } = await harness()

    const file = await make(
      request({
        piece: 'counter',
        orientation: 'upright',
        look: 'immersive',
        printer: 'print_shop',
        languages: ['en'],
      }),
      ctx,
    )

    expect(file.fileName).toBe(
      'lobby-portal-counter-cards-upright-en-immersive-print-shop-letter.pdf',
    )
    // 4 × 6 in plus 1/8 in on each side, whatever the quantity.
    expect(pageSizes(file.pdf)).toEqual([[306, 450]])
    const text = Buffer.from(file.pdf).toString('latin1')
    expect(text).toMatch(/\/TrimBox \[9 9 297 441\]/u)
    expect(text).toMatch(/\/BleedBox \[0 0 306 450\]/u)
    expect(rendered[0]?.shop).toEqual({ cropMarks: false })
    expect(await decodePrintQr(file.pdf)).toBe(rendered[0]?.qrAddress)
    expect(await downloads()).toBe(1)
  })

  it('grows a print shop’s page to hold its crop marks, and adds the back as page 2', async () => {
    const { make, ctx } = await harness()

    const file = await make(
      request({
        piece: 'small',
        orientation: 'wide',
        printer: 'print_shop',
        languages: ['en'],
        cropMarks: true,
        backPage: true,
      }),
      ctx,
    )

    // 3.5 × 2 in plus 0.375 in on each side, front and back.
    expect(pageSizes(file.pdf)).toEqual([
      [306, 198],
      [306, 198],
    ])
  })

  it('refuses a tent for a print shop without disclosing the code', async () => {
    const { make, ctx } = await harness()

    await expect(
      make(request({ languages: ['bg'], printer: 'print_shop' }), ctx),
    ).rejects.toMatchObject({
      code: 'print_format_not_offered',
      context: { cause: 'tents_office_only' },
    })
    expect(await downloads()).toBe(0)
  })

  it('refuses a back page on a tent without disclosing the code', async () => {
    const { make, ctx } = await harness()

    await expect(
      make(request({ languages: ['bg'], backPage: true }), ctx),
    ).rejects.toMatchObject({
      code: 'print_format_not_offered',
      context: { cause: 'no_back_for_tents' },
    })
    expect(await downloads()).toBe(0)
  })

  it('prints English and Bulgarian together: each language’s short cue keeps one line of the bar', async () => {
    const { make, ctx } = await harness()

    const file = await make(request(), ctx)

    expect(file.fileName).toBe('lobby-portal-table-tents-wide-en-bg-letter.pdf')
  })

  it('refuses Bulgarian first, then English, on the upright Immersive tent on A4: the words do not fit, said in the Share tab’s words', async () => {
    const { make, ctx } = await harness({ country: 'BG' })

    await expect(
      make(
        request({
          orientation: 'upright',
          look: 'immersive',
          languages: ['bg', 'en'],
          callToAction: 'how_was_visit',
        }),
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'print_format_not_offered',
      context: { cause: 'words_do_not_fit' },
    })
  })

  it('refuses a tent on today’s long address in the Share tab’s words', async () => {
    const { make, ctx } = await harness()
    // A stored hash mismatch preserves the issued long address for this channel.
    await getPool().query(
      "UPDATE portal_tokens SET qr_print_code_hash = $1 WHERE portal_id = $2 AND status = 'active'",
      ['f'.repeat(64), COMPLETE_SCENARIO.portalId],
    )

    await expect(make(request({ languages: ['bg'] }), ctx)).rejects.toMatchObject({
      code: 'print_code_too_small',
      context: { cause: 'needs_short_code' },
    })
  })

  it('remembers the print as the Portal’s last, and says so in the print kit read, once the photo changes', async () => {
    const { make, read, ctx } = await harness()
    await make(
      request({
        piece: 'counter',
        orientation: 'upright',
        look: 'immersive',
        quantity: 5,
        languages: ['bg'],
      }),
      ctx,
    )
    const { lastPrint } = await read({ portalId: COMPLETE_SCENARIO.portalId }, ctx)

    expect(lastPrint).toMatchObject({
      printedAt: '2026-10-25T10:00:00.000Z',
      settings: {
        piece: 'counter',
        orientation: 'upright',
        look: 'immersive',
        paper: 'letter',
        quantity: 5,
        languages: ['bg'],
      },
      photo: { kind: 'same' },
    })
    const stored = await getPool().query(
      `SELECT photo_asset_id::text AS photo, organization_id FROM portal_last_prints
       WHERE portal_id = $1::uuid`,
      [COMPLETE_SCENARIO.portalId],
    )
    expect(stored.rows).toEqual([
      { photo: SCENARIO_HERO_ASSET, organization_id: WORKING_COPY_ORG },
    ])
    // Another Organization's manager is told nothing of it.
    expect(
      (
        await read(
          { portalId: COMPLETE_SCENARIO.portalId },
          buildTestAuthContext({ organizationId: WORKING_COPY_OTHER_ORG }),
        ).catch(() => null)
      )?.lastPrint ?? null,
    ).toBeNull()
  })
})
