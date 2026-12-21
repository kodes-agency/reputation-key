import { describe, expect, it } from 'vitest'
import type {
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '#/contexts/reputation/replies/reply-detail.contracts'
import {
  detailSegments,
  firstChoices,
  groupDecisions,
  liveRepair,
  repairKey,
  repairReducer,
  INITIAL_REPAIR,
  type DetailRepairPreview,
  type RepairState,
} from './reply-detail-repair-model'

const SIGNER = '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11'
const CONTACT = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'

const part = (
  overrides: Partial<ReplyDetailWarningPart> = {},
): ReplyDetailWarningPart => ({
  blockId: SIGNER,
  kind: 'signer',
  attachedLanguageTag: 'en-Latn',
  highlights: [{ start: 8, end: 12 }],
  absent: false,
  cleanupRequired: false,
  reasons: ['edited'],
  actions: ['remove', 'reapply'],
  ...overrides,
})

const group = (...parts: ReplyDetailWarningPart[]): ReplyDetailWarningGroup => ({
  blockIds: parts.map((p) => p.blockId),
  highlights: parts.flatMap((p) => p.highlights),
  parts,
})

const preview = (overrides: Partial<DetailRepairPreview> = {}): DetailRepairPreview => ({
  status: 'detail_preview',
  outcome: 'text',
  resultText: 'Danke 😊 ',
  removed: [{ start: 8, end: 12 }],
  inserted: [],
  resolvedBlockIds: [SIGNER],
  ...overrides,
})

describe('detail highlights', () => {
  it('counts positions in code points, not UTF-16 units', () => {
    expect(detailSegments('Danke 😊 Maya', [{ start: 8, end: 12 }])).toEqual([
      { text: 'Danke 😊 ', marked: false },
      { text: 'Maya', marked: true },
    ])
  })

  it('sorts and merges ranges that touch or overlap', () => {
    expect(
      detailSegments('abcdefgh', [
        { start: 5, end: 7 },
        { start: 1, end: 3 },
        { start: 2, end: 5 },
      ]),
    ).toEqual([
      { text: 'a', marked: false },
      { text: 'bcdefg', marked: true },
      { text: 'h', marked: false },
    ])
  })

  it('marks nothing when a range does not fit the text it is drawn on', () => {
    expect(detailSegments('Maya', [{ start: 2, end: 9 }])).toEqual([
      { text: 'Maya', marked: false },
    ])
    expect(detailSegments('Maya', [{ start: 3, end: 3 }])).toEqual([
      { text: 'Maya', marked: false },
    ])
    expect(detailSegments('', [])).toEqual([])
  })
})

describe('decisions for one group', () => {
  it('starts each part on reapply when it is offered, else on remove', () => {
    const contact = part({ blockId: CONTACT, kind: 'contact', actions: ['remove'] })
    expect(firstChoices(group(part(), contact))).toEqual({
      [SIGNER]: 'reapply',
      [CONTACT]: 'remove',
    })
    expect(firstChoices(group(part({ actions: [] })))).toEqual({})
  })

  it('decides every part of the group, in order, with a permitted action', () => {
    const contact = part({ blockId: CONTACT, kind: 'contact', actions: ['remove'] })
    const both = group(part(), contact)
    expect(groupDecisions(both, { [SIGNER]: 'remove', [CONTACT]: 'remove' })).toEqual([
      { blockId: SIGNER, action: 'remove' },
      { blockId: CONTACT, action: 'remove' },
    ])
    expect(groupDecisions(both, { [SIGNER]: 'remove' })).toBeNull()
    expect(groupDecisions(both, { [SIGNER]: 'remove', [CONTACT]: 'reapply' })).toBeNull()
  })
})

describe('repair state', () => {
  const key = repairKey('Danke 😊 Maya', [group(part())])
  const decisions = [{ blockId: SIGNER, action: 'remove' }] as const
  const ask = (state: RepairState, request: number): RepairState =>
    repairReducer(state, {
      type: 'preview',
      request,
      key,
      group: group(part()),
      decisions: [...decisions],
    })
  const start = ask(INITIAL_REPAIR, 1)

  it('keys on the text and every warning, so any change of either is a new key', () => {
    expect(repairKey('Danke 😊 Maya!', [group(part())])).not.toBe(key)
    expect(repairKey('Danke 😊 Maya', [group(part({ actions: ['remove'] }))])).not.toBe(
      key,
    )
    expect(repairKey('Danke 😊 Maya', [group(part())])).toBe(key)
  })

  it('shows a preview only for the request that is still current', () => {
    expect(start.phase.status).toBe('previewing')
    const shown = repairReducer(start, {
      type: 'previewed',
      request: 1,
      preview: preview(),
    })
    expect(shown.phase).toMatchObject({ status: 'reviewing', preview: preview() })

    const cancelled = repairReducer(start, { type: 'cancel' })
    expect(
      repairReducer(cancelled, { type: 'previewed', request: 1, preview: preview() })
        .phase,
    ).toEqual({ status: 'idle' })

    const again = ask(cancelled, 2)
    const late = repairReducer(again, {
      type: 'previewed',
      request: 1,
      preview: preview(),
    })
    expect(late.phase.status).toBe('previewing')
  })

  it('drops a preview that comes back after the draft changed', () => {
    const later = repairKey('Danke 😊 Maya, GM', [group(part())])
    const moved = repairReducer(start, { type: 'sync', key: later })
    expect(moved.phase).toEqual({ status: 'idle' })
    expect(
      repairReducer(moved, { type: 'previewed', request: 1, preview: preview() }).phase,
    ).toEqual({ status: 'idle' })
    expect(repairReducer(start, { type: 'sync', key })).toBe(start)
  })

  it('refuses a preview that resolves other blocks than the group asked about', () => {
    for (const resolvedBlockIds of [[SIGNER, CONTACT], [], [CONTACT]]) {
      const result = repairReducer(start, {
        type: 'previewed',
        request: 1,
        preview: preview({ resolvedBlockIds }),
      })
      expect(result.phase.status).toBe('failed')
      expect(result.phase.status === 'failed' && String(result.phase.error)).toContain(
        'Review the affected details again.',
      )
    }
  })

  it('keeps a failure on its group until the next request', () => {
    const failed = repairReducer(start, {
      type: 'failed',
      request: 1,
      error: new Error('offline'),
    })
    expect(failed.phase).toMatchObject({ status: 'failed', groupKey: SIGNER })
    expect(repairReducer(failed, { type: 'failed', request: 99, error: 'x' })).toBe(
      failed,
    )
    expect(ask(failed, 2).phase.status).toBe('previewing')
  })

  it('reads as idle for words other than the ones it was asked about', () => {
    const shown = repairReducer(start, {
      type: 'previewed',
      request: 1,
      preview: preview(),
    })
    expect(liveRepair(shown, key).status).toBe('reviewing')
    expect(liveRepair(shown, repairKey('Other', [])).status).toBe('idle')
  })
})
