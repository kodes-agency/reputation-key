// Pure text mapping for directory blocks in a reply (property-reply-voice
// design, "Keep the check through edits"). Positions are half-open and counted
// in Unicode code points. Nothing here keeps a block's words: a block is
// followed only by comparing the exact previous slice with the next text.

import type { ReplyDetailRange } from './reply-detail.contracts'
import {
  MAX_REPLY_DETAIL_OFFSET,
  MAX_REPLY_DETAIL_RANGES,
} from './reply-detail.contracts'

export type CodePoints = readonly string[]

/** A maximal run of deletions and insertions between two equal characters. */
export type TextHunk = Readonly<{
  oldStart: number
  oldEnd: number
  newStart: number
  newEnd: number
}>

export type TextMapping = Readonly<{
  /** New position of each old code point, or -1 when it was deleted. */
  oldToNew: Int32Array
  hunks: readonly TextHunk[]
}>

export const codePoints = (text: string): string[] => Array.from(text)

function assertWithinLimit(text: CodePoints): void {
  if (text.length > MAX_REPLY_DETAIL_OFFSET) {
    throw new RangeError('A reply is longer than the detail mapping limit.')
  }
}

/**
 * For each cell (i, j) whose characters differ, whether the shortest
 * insert/delete script deletes a[i] (bit set) or inserts b[j]. Ties delete.
 * Only two rows of LCS lengths are kept; the decisions are one bit per cell.
 */
function deletionChoices(a: CodePoints, b: CodePoints): Uint8Array {
  const width = b.length + 1
  const choices = new Uint8Array(Math.ceil(((a.length + 1) * width) / 8))
  let below = new Uint16Array(width)
  let row = new Uint16Array(width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    row[b.length] = 0
    for (let j = b.length - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (below[j + 1] ?? 0) + 1
        continue
      }
      const deleteScore = below[j] ?? 0
      const insertScore = row[j + 1] ?? 0
      if (deleteScore >= insertScore) {
        const cell = i * width + j
        choices[cell >> 3] = (choices[cell >> 3] ?? 0) | (1 << (cell & 7))
        row[j] = deleteScore
      } else {
        row[j] = insertScore
      }
    }
    ;[below, row] = [row, below]
  }
  return choices
}

/**
 * The shortest insert/delete edit script from `before` to `after`, walked from
 * the start: an equal character is kept, otherwise deletion wins a tie. A
 * common prefix is kept without the table because the walk would keep it too.
 */
export function mapText(before: CodePoints, after: CodePoints): TextMapping {
  assertWithinLimit(before)
  assertWithinLimit(after)
  let prefix = 0
  while (
    prefix < before.length &&
    prefix < after.length &&
    before[prefix] === after[prefix]
  )
    prefix += 1
  const a = before.slice(prefix)
  const b = after.slice(prefix)
  const choices = deletionChoices(a, b)
  const width = b.length + 1
  const oldToNew = new Int32Array(before.length).fill(-1)
  for (let k = 0; k < prefix; k += 1) oldToNew[k] = k
  const hunks: TextHunk[] = []
  let open: { oldStart: number; newStart: number } | null = null
  const close = (i: number, j: number) => {
    if (open === null) return
    hunks.push({
      oldStart: open.oldStart + prefix,
      oldEnd: i + prefix,
      newStart: open.newStart + prefix,
      newEnd: j + prefix,
    })
    open = null
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close(i, j)
      oldToNew[i + prefix] = j + prefix
      i += 1
      j += 1
      continue
    }
    open ??= { oldStart: i, newStart: j }
    const cell = i * width + j
    const deletes =
      j === b.length ||
      (i < a.length && (((choices[cell >> 3] ?? 0) >> (cell & 7)) & 1) === 1)
    if (deletes) i += 1
    else j += 1
  }
  close(i, j)
  return { oldToNew, hunks }
}

/** Sorted, non-empty ranges with overlapping and touching ones joined. */
export function mergeRanges(ranges: readonly ReplyDetailRange[]): ReplyDetailRange[] {
  const sorted = ranges
    .filter((range) => range.end > range.start)
    .sort((x, y) => x.start - y.start || x.end - y.end)
  const merged: ReplyDetailRange[] = []
  for (const range of sorted) {
    const last = merged.at(-1)
    if (last && range.start <= last.end) {
      merged[merged.length - 1] = {
        start: last.start,
        end: Math.max(last.end, range.end),
      }
    } else {
      merged.push({ start: range.start, end: range.end })
    }
  }
  return merged
}

export const rangesIntersect = (x: ReplyDetailRange, y: ReplyDetailRange): boolean =>
  x.start < y.end && y.start < x.end

/** Every complete occurrence of `needle`, overlapping ones included. */
export function findOccurrences(
  haystack: CodePoints,
  needle: CodePoints,
): ReplyDetailRange[] {
  if (needle.length === 0) return []
  const found: ReplyDetailRange[] = []
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    let k = 0
    while (k < needle.length && haystack[start + k] === needle[k]) k += 1
    if (k === needle.length) found.push({ start, end: start + needle.length })
  }
  return found
}

export type MappedRange = Readonly<{
  /** Kept characters of the range at their new positions. */
  survivors: ReplyDetailRange[]
  /** Text typed in place of, or inside, the range: it may be prose. */
  absorbed: ReplyDetailRange[]
  /** Every character kept, still contiguous, nothing typed inside. */
  intact: boolean
}>

function survivorsOf(oldToNew: Int32Array, range: ReplyDetailRange): ReplyDetailRange[] {
  const kept: ReplyDetailRange[] = []
  for (let k = range.start; k < Math.min(range.end, oldToNew.length); k += 1) {
    const next = oldToNew[k] ?? -1
    if (next >= 0) kept.push({ start: next, end: next + 1 })
  }
  return mergeRanges(kept)
}

/** Kept characters of ranges after a known edit, at their new positions. */
export function shiftRanges(
  oldToNew: Int32Array,
  ranges: readonly ReplyDetailRange[],
): ReplyDetailRange[] {
  return mergeRanges(ranges.flatMap((range) => survivorsOf(oldToNew, range)))
}

/**
 * Carry one range through an edit. A hunk touches the range when it deletes a
 * character of it, or inserts strictly between two of its characters; what it
 * inserts is carried too. Text typed at either boundary is not.
 */
export function mapRange(mapping: TextMapping, range: ReplyDetailRange): MappedRange {
  const survivors = survivorsOf(mapping.oldToNew, range)
  const absorbed = mergeRanges(
    mapping.hunks
      .filter((hunk) =>
        hunk.oldEnd > hunk.oldStart
          ? hunk.oldStart < range.end && hunk.oldEnd > range.start
          : hunk.oldStart > range.start && hunk.oldStart < range.end,
      )
      .map((hunk) => ({ start: hunk.newStart, end: hunk.newEnd })),
  )
  const length = range.end - range.start
  const intact =
    absorbed.length === 0 &&
    survivors.length === 1 &&
    survivors[0] !== undefined &&
    survivors[0].end - survivors[0].start === length &&
    range.end <= mapping.oldToNew.length
  return { survivors, absorbed, intact }
}

export type TextEdit = Readonly<{ start: number; end: number; insert: CodePoints }>

export type EditedText = Readonly<{
  text: string[]
  oldToNew: Int32Array
  /** Where each edit's inserted text sits in the result, in edit order. */
  inserted: ReplyDetailRange[]
}>

const isOuterWhitespace = (point: string) => /^\s$/u.test(point)

/**
 * Apply known, disjoint edits once, then trim outer whitespace (the ordinary
 * reply rule). Every kept character is mapped, so surviving blocks move with
 * exact positions instead of a second comparison.
 */
export function applyTextEdits(text: CodePoints, edits: readonly TextEdit[]): EditedText {
  const ordered = [...edits].sort((x, y) => x.start - y.start)
  ordered.forEach((edit, index) => {
    const previous = ordered[index - 1]
    if (
      edit.start > edit.end ||
      edit.end > text.length ||
      (previous && previous.end > edit.start)
    )
      throw new RangeError('Detail edits must be disjoint ranges of the text.')
  })
  const out: string[] = []
  const oldToNew = new Int32Array(text.length).fill(-1)
  const insertedByEdit = new Map<TextEdit, ReplyDetailRange>()
  let cursor = 0
  for (const edit of ordered) {
    for (; cursor < edit.start; cursor += 1) {
      oldToNew[cursor] = out.length
      out.push(text[cursor] ?? '')
    }
    insertedByEdit.set(edit, { start: out.length, end: out.length + edit.insert.length })
    out.push(...edit.insert)
    cursor = edit.end
  }
  for (; cursor < text.length; cursor += 1) {
    oldToNew[cursor] = out.length
    out.push(text[cursor] ?? '')
  }
  let lead = 0
  while (lead < out.length && isOuterWhitespace(out[lead] ?? '')) lead += 1
  let tail = out.length
  while (tail > lead && isOuterWhitespace(out[tail - 1] ?? '')) tail -= 1
  const shift = (position: number) =>
    position < lead || position >= tail ? -1 : position - lead
  const clamp = (range: ReplyDetailRange) => ({
    start: Math.min(Math.max(range.start, lead), tail) - lead,
    end: Math.max(Math.min(range.end, tail), lead) - lead,
  })
  return {
    text: out.slice(lead, tail),
    oldToNew: oldToNew.map((position) => (position < 0 ? -1 : shift(position))),
    inserted: edits.map((edit) =>
      clamp(insertedByEdit.get(edit) ?? { start: 0, end: 0 }),
    ),
  }
}

/** The text unchanged, every character kept in place. */
export function unchangedText(text: CodePoints): EditedText {
  return { text: [...text], oldToNew: Int32Array.from(text.keys()), inserted: [] }
}

export const coveredLength = (ranges: readonly ReplyDetailRange[]): number =>
  ranges.reduce((sum, range) => sum + range.end - range.start, 0)

/**
 * Merged ranges within the stored bound. Past it, one covering span replaces
 * them and is flagged, since it may now include prose.
 */
export function boundRanges(
  ranges: readonly ReplyDetailRange[],
  ambiguous: boolean,
): Readonly<{ ranges: ReplyDetailRange[]; ambiguous: boolean }> {
  const merged = mergeRanges(ranges)
  const first = merged[0]
  const last = merged.at(-1)
  if (merged.length <= MAX_REPLY_DETAIL_RANGES || !first || !last)
    return { ranges: merged, ambiguous }
  return { ranges: [{ start: first.start, end: last.end }], ambiguous: true }
}

/** Ranges that overlap or meet: their locations cannot be told apart. */
const rangesTouch = (x: ReplyDetailRange, y: ReplyDetailRange) =>
  x.start <= y.end && y.start <= x.end

type Ranged = Readonly<{ id: string; ranges: readonly ReplyDetailRange[] }>

/**
 * Items joined into one group wherever their ranges overlap or meet, ordered by
 * position and then ID. An item with no range stays alone.
 */
export function groupTouching<T extends Ranged>(items: readonly T[]): T[][] {
  let groups: T[][] = []
  for (const item of items) {
    const meets = (group: readonly T[]) =>
      group.some((other) =>
        other.ranges.some((x) => item.ranges.some((y) => rangesTouch(x, y))),
      )
    groups = [...groups.filter((g) => !meets(g)), [...groups.filter(meets).flat(), item]]
  }
  const startOf = (ranges: readonly ReplyDetailRange[]) =>
    ranges[0]?.start ?? Number.POSITIVE_INFINITY
  const order = (x: T, y: T) =>
    startOf(x.ranges) - startOf(y.ranges) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)
  return groups
    .map((group) => [...group].sort(order))
    .sort((x, y) => (x[0] && y[0] ? order(x[0], y[0]) : 0))
}
