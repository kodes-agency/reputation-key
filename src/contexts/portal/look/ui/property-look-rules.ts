// What the Property look page decides without a screen: how a typed colour is
// read, what a draft would write, what is wrong with it, what a guest could not
// read, which portals the look reaches, and what the status line says.
// Pure, so the wording and the rules are pinned by tests.
import type { PresentationDraft } from '#/contexts/portal/application/portal-management-contracts'
import type { PortalLookSources } from '#/contexts/portal/application/portal-management-contracts'
import { isServerFunctionError } from '#/shared/auth/server-function-error'
import { isFieldForLightText } from '#/shared/domain/portal-field-colour'
import {
  lookFieldOf,
  readLookContrast,
  type LookBackgroundMode,
  type LookReadout,
} from '#/shared/domain/portal-look-readout'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import type { PortalLanguageSet } from '#/contexts/portal/editor/ui/portal-languages/portal-languages-rules'
import { describeOwnLooks, followsAnyPart, sourcesOf } from './property-look-reach'
import type { SavePropertyLookInput } from '../property-look.contracts'

export const WORDMARK_MAX = 24

/** The Property look as the page edits it. */
export type LookDraft = PresentationDraft &
  Readonly<{
    accent: string
    backgroundMode: LookBackgroundMode
    /** The manual background; kept while the background is automatic, but unused. */
    field: string
    /** Empty means none. */
    wordmark: string
  }>

type LookProfile = PresentationDraft &
  Readonly<{
    primaryColor: string
    backgroundColor: string
    backgroundMode: LookBackgroundMode
    wordmark: string | null
  }>

/** A colour typed or pasted: `#rrggbb`, `rrggbb` or the short `#rgb`, as `#RRGGBB`; else null. */
export function parseColourInput(text: string): string | null {
  const digits = text.trim().replace(/^#/u, '')
  const full = /^[0-9a-f]{3}$/iu.test(digits)
    ? [...digits].map((digit) => `${digit}${digit}`).join('')
    : digits
  return /^[0-9a-f]{6}$/iu.test(full) ? `#${full.toUpperCase()}` : null
}

export function lookDraftOf(profile: LookProfile): LookDraft {
  return {
    ...(profile.guestLayout ? { guestLayout: profile.guestLayout } : {}),
    ...(profile.ratingQuestion ? { ratingQuestion: profile.ratingQuestion } : {}),
    accent: profile.primaryColor.toUpperCase(),
    backgroundMode: profile.backgroundMode,
    field: profile.backgroundColor.toUpperCase(),
    wordmark: profile.wordmark ?? '',
  }
}

/** Only fields sent in an unconfirmed write need repeating after a revert. */
export function lookInputOf(
  propertyId: string,
  draft: LookDraft,
  saved?: LookDraft,
  unconfirmed?: SavePropertyLookInput | null,
) {
  const wordmark = draft.wordmark.trim()
  const presentation = {
    propertyId,
    ...(draft.guestLayout &&
    (unconfirmed?.guestLayout || draft.guestLayout !== saved?.guestLayout)
      ? { guestLayout: draft.guestLayout }
      : {}),
    ...(draft.ratingQuestion &&
    (unconfirmed?.ratingQuestion || draft.ratingQuestion !== saved?.ratingQuestion)
      ? { ratingQuestion: draft.ratingQuestion }
      : {}),
  }
  if (
    saved &&
    !(unconfirmed && 'accentColour' in unconfirmed) &&
    sameColoursAndName(saved, draft) &&
    ('guestLayout' in presentation || 'ratingQuestion' in presentation)
  )
    return presentation
  return {
    ...presentation,
    accentColour: draft.accent,
    backgroundMode: draft.backgroundMode,
    ...(draft.backgroundMode === 'manual' ? { backgroundColour: draft.field } : {}),
    wordmark: wordmark === '' ? null : wordmark,
  }
}

/** Whether two drafts would write the same thing. */
export function lookIsUnchanged(saved: LookDraft, draft: LookDraft): boolean {
  return (
    saved.guestLayout === draft.guestLayout &&
    saved.ratingQuestion === draft.ratingQuestion &&
    sameColoursAndName(saved, draft)
  )
}

function sameColoursAndName(saved: LookDraft, draft: LookDraft) {
  return (
    saved.accent === draft.accent &&
    saved.backgroundMode === draft.backgroundMode &&
    (draft.backgroundMode === 'auto' || saved.field === draft.field) &&
    saved.wordmark.trim() === draft.wordmark.trim()
  )
}

/** The readout the draft would show a guest; null while a colour is not complete. */
export function readoutOf(draft: LookDraft): LookReadout | null {
  return readLookContrast({
    accent: draft.accent,
    backgroundMode: draft.backgroundMode,
    backgroundColour: draft.field,
  })
}

/**
 * Why the draft cannot be saved, in words for the manager; null when it can.
 * An accent that is hard to see on its field is not one: the guest page draws
 * the text colour in its place, so the page says so and the save goes on.
 */
export function lookProblemOf(draft: LookDraft): string | null {
  if (draft.wordmark.trim().length > WORDMARK_MAX) {
    return `The short name can be at most ${WORDMARK_MAX} characters`
  }
  const readout = readoutOf(draft)
  if (readout === null) return 'Enter the colors as six hex digits'
  if (!readout.smallText.isReadable) {
    return 'Page text cannot be read on this background'
  }
  return null
}

/**
 * The colour a custom background starts from: the one stored when light text
 * can be read on it, else the field the page paints now. The stored colour of
 * a Property that never chose one is the white of the old three-colour form,
 * which would be refused the moment "Custom" was picked.
 */
export function customFieldOf(draft: LookDraft): string {
  if (isFieldForLightText(draft.field)) return draft.field
  return (
    lookFieldOf({
      accent: draft.accent,
      backgroundMode: 'auto',
      backgroundColour: draft.field,
    }) ?? draft.field
  )
}

/** The server's own sentence for a 4xx refusal; null for a failure a retry could fix. */
export function refusalOf(error: unknown): string | null {
  return isServerFunctionError(error) && error.status >= 400 && error.status < 500
    ? error.message
    : null
}

type ReadoutProblems = Readonly<{
  /** The accent the field cannot show, said at the Accent field; null when there is nothing to say. */
  accent: string | null
  /** What else a guest could not read. */
  lines: readonly string[]
}>

const ACCENT_TOO_DARK =
  'This accent is too dark for the background, so customers see a light button and light stars instead.'
const BACKGROUND_UNREADABLE =
  'Text can’t be read on this background. Choose a darker one.'
const BUTTON_TEXT_HARD =
  'Button text is hard to read in this color. Choose another accent.'

/**
 * What is wrong with a look, in sentences. An accent that fails on a background
 * light text cannot be read on is not blamed: the background is the fault.
 */
export function readoutProblems(readout: LookReadout): ReadoutProblems {
  const { smallText, buttonText, accentOnField } = readout
  return {
    accent: smallText.isReadable && !accentOnField.isReadable ? ACCENT_TOO_DARK : null,
    lines: [
      ...(smallText.isReadable ? [] : [BACKGROUND_UNREADABLE]),
      ...(buttonText.isReadable ? [] : [BUTTON_TEXT_HARD]),
    ],
  }
}

// ── The portals the look reaches ─────────────────────────────────────────────

export type AffectedPortalRow = Readonly<{
  portalId: string
  name: string
  /** A staff member's own portal is `personal`. Left out, it is an ordinary one. */
  kind?: 'place' | 'personal'
  publicationState: 'draft' | 'published' | 'disabled' | 'archived'
  group: Readonly<{ id: string; name: string }> | null
  /**
   * Changes saved to the draft that guests do not see yet (the portals overview
   * reads it for every portal). Left out where the page was not given it; the
   * status line then says only how many portals use the look.
   */
  pendingChangeCount?: number
  /**
   * Where the portal's photo, colours, and name and logo come from (ADR 0070).
   * Left out where the page was not given it: the portal follows the whole look.
   */
  lookSources?: PortalLookSources
}>

/** The portals the look still reaches: each follows at least one of its parts. */
type FollowingPortals = Readonly<{
  live: readonly AffectedPortalRow[]
  drafts: readonly AffectedPortalRow[]
  /** As `AffectedPortals.waiting`, over these live portals only. */
  waiting: number | null
}>

export type AffectedPortals = Readonly<{
  /** Live portals: a published look reaches them only when they are published again. */
  live: readonly AffectedPortalRow[]
  /** Never published: they pick the look up when they first go live. */
  drafts: readonly AffectedPortalRow[]
  /** The list the page shows, live first. */
  listed: readonly AffectedPortalRow[]
  /**
   * How many live portals have saved changes waiting to publish (the look's, or
   * any other); null when the rows do not say, or are outdated.
   */
  waiting: number | null
  /** The listed portals an edit of the look can still reach; the line under the title counts only these. */
  following: FollowingPortals
  /** The listed portals with their own photo, colours, and name and logo: nothing here reaches them. */
  independent: readonly AffectedPortalRow[]
}>

const waitingAmong = (
  live: readonly AffectedPortalRow[],
  isOutdated: boolean,
): number | null =>
  !isOutdated && live.every((row) => row.pendingChangeCount !== undefined)
    ? live.filter((row) => (row.pendingChangeCount ?? 0) > 0).length
    : null

/**
 * Archived and switched-off portals show no guest page, so the look does not reach them.
 * `isOutdated`: the rows were read before the last save, so what they say is waiting
 * cannot be trusted.
 */
export function affectedPortals(
  rows: readonly AffectedPortalRow[],
  isOutdated = false,
): AffectedPortals {
  const live = rows.filter((row) => row.publicationState === 'published')
  const drafts = rows.filter((row) => row.publicationState === 'draft')
  const follows = (row: AffectedPortalRow) => followsAnyPart(sourcesOf(row))
  const followingLive = live.filter(follows)
  return {
    live,
    drafts,
    listed: [...live, ...drafts],
    waiting: waitingAmong(live, isOutdated),
    following: {
      live: followingLive,
      drafts: drafts.filter(follows),
      waiting: waitingAmong(followingLive, isOutdated),
    },
    independent: [...live, ...drafts].filter((row) => !follows(row)),
  }
}

/**
 * The portal the preview draws until one is chosen: the first ordinary one, those the
 * look still reaches before the rest. A staff member's portal only stands in for it
 * where there is no ordinary one.
 */
export function defaultPreviewPortal(
  affected: AffectedPortals,
): AffectedPortalRow | null {
  const { live, drafts } = affected.following
  const candidates = [...live, ...drafts, ...affected.listed]
  return candidates.find((row) => row.kind !== 'personal') ?? candidates[0] ?? null
}

export function describeAffected(affected: AffectedPortals): string {
  const { live, drafts } = affected.following
  const parts = [
    live.length > 0 ? `${live.length} live` : null,
    drafts.length > 0 ? `${drafts.length} draft` : null,
  ].filter((part): part is string => part !== null)
  if (parts.length > 0) return parts.join(' · ')
  return affected.listed.length === 0 ? 'No portals yet' : 'Every portal has its own look'
}

// ── The status line ──────────────────────────────────────────────────────────

export type LookSaveState = Readonly<{
  status: 'idle' | 'pending' | 'saving' | 'saved' | 'invalid' | 'error'
  /** Why a refused edit was not written: the page's own rule, or the server's refusal. */
  reason?: string
}>

export type LookStatus = Readonly<{
  text: string
  tone: 'quiet' | 'busy' | 'ok' | 'warn'
  canRetry: boolean
}>

/**
 * Whether guests have the saved look, as far as the rows say: "uses" only says
 * the look is meant for the portal, so when the rows say what is waiting the
 * line says that instead. The count is of portals with any change waiting.
 */
function reachOf(affected: AffectedPortals): string {
  const live = affected.following.live.length
  if (live === 0) {
    return affected.live.length > 0
      ? 'every live portal has its own look'
      : 'no live portal uses this look yet'
  }
  const { waiting } = affected.following
  if (waiting === null) {
    return live === 1
      ? '1 live portal uses this look'
      : `${live} live portals use this look`
  }
  if (waiting === 0) {
    return live === 1
      ? 'the live portal shows this look'
      : `all ${live} live portals show this look`
  }
  if (live === 1) return 'changes are waiting to go live on the live portal'
  return waiting === live
    ? `changes are waiting to go live on all ${live} portals`
    : `changes are waiting to go live on ${waiting} of ${live} portals`
}

/** How far the look reaches, then the portals that differ from it ("Spa has its own photo and colours"). */
function usersOf(affected: AffectedPortals): string {
  const reach = reachOf(affected)
  // "Every live portal has its own look" already says it.
  const everyLiveIsOwn = affected.live.length > 0 && affected.following.live.length === 0
  const own = everyLiveIsOwn ? null : describeOwnLooks(affected.listed)
  return own === null ? reach : `${reach} · ${own}`
}

export function describeLookStatus(
  state: LookSaveState,
  affected: AffectedPortals,
): LookStatus {
  const users = usersOf(affected)
  switch (state.status) {
    case 'pending':
    case 'saving':
      return { text: 'Saving…', tone: 'busy', canRetry: false }
    case 'saved':
      return { text: `Saved as a draft · ${users}`, tone: 'ok', canRetry: false }
    case 'invalid':
      return {
        text: `Not saved · ${state.reason ?? 'check the highlighted fields'}`,
        tone: 'warn',
        canRetry: false,
      }
    case 'error':
      // A refusal in words (switched off, not allowed) is not cured by trying again.
      return state.reason === undefined
        ? { text: 'Not saved', tone: 'warn', canRetry: true }
        : { text: `Not saved · ${state.reason}`, tone: 'warn', canRetry: false }
    case 'idle':
      return {
        text: users.charAt(0).toUpperCase() + users.slice(1),
        tone: 'quiet',
        canRetry: false,
      }
  }
}

// ── Default languages ────────────────────────────────────────────────────────

/** The ordered default languages as the language rules read them: the fallback first. */
export function languageSetOf(locales: readonly GuestLocale[]): PortalLanguageSet {
  const [primary = 'en', ...additional] = locales
  return { primary, additional }
}
