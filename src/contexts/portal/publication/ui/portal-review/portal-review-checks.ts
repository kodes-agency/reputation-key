// The checks of Review & publish as sentences. The review read says which gates
// stand in the way (a blocked check), which findings only deserve a note (a
// warning) and which passed; this decides the words and where each is fixed.
// Pure: the page draws the pieces. A blocked check is one the server would
// refuse the publication on, so every blocked line says what to do about it; a
// warning says what guests would read instead and that publishing can go on.
import { plural } from '#/shared/format/format'
import type {
  MissingPortalText,
  ReviewCheck,
  ReviewLanguageRow,
} from '#/contexts/portal/application/portal-management-contracts'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import type {
  PortalResponsibleManagerState,
  ResponsibleManagerMember,
} from '#/contexts/portal/workspace/ui/portal-detail-types'
import {
  englishLanguage,
  joinPhrases,
  nativeLanguage,
  plain,
  quoted,
  type Phrase,
} from '#/contexts/portal/workspace/ui/portal-history-phrase'
import {
  PORTAL_EDITOR_SECTION_LABELS,
  type PortalEditorSection,
} from '#/contexts/portal/editor/ui/portal-editor-sections'

/** Where a blocked check is put right: a section of the Page tab, or the Share tab. */
export type ReviewFixTarget =
  | Readonly<{ tab: 'page'; section: PortalEditorSection }>
  | Readonly<{ tab: 'share' }>

/**
 * Who can put a check right. A Portal's own checks are the responsible
 * managers' to fix; the Property-level gates (its Google link, its availability,
 * its time zone) need the Property's settings, which a manager of one Portal may
 * not be allowed to change, so they are left to an account admin.
 */
export type ReviewFixer = 'portal_managers' | 'account_admin'

const PROPERTY_LEVEL_CODES: ReadonlySet<ReviewCheck['code']> = new Set([
  'property_available',
  'google_destination',
  'time_zone',
])

function fixerOf(check: ReviewCheck, fix: ReviewFixTarget | null): ReviewFixer {
  if (PROPERTY_LEVEL_CODES.has(check.code)) return 'account_admin'
  if (fix?.tab === 'page' && fix.section === 'look') return 'account_admin'
  // A Portal override only applies once the Property has its own wording.
  if (check.code === 'primary_text' || check.code === 'copied_text') {
    return check.keys.every(isLinkKey) ? 'portal_managers' : 'account_admin'
  }
  return 'portal_managers'
}

export type ReviewCheckLine = Readonly<{
  id: string
  status: ReviewCheck['status']
  title: Phrase
  detail: Phrase | null
  /** Said after a warning: it does not stop the publication. */
  note: string | null
  fix: ReviewFixTarget | null
  /** Who can put it right; null for a check that passed. */
  fixer: ReviewFixer | null
}>

export type ReviewCheckContext = Readonly<{
  /** The texts the check's language is missing, to name a link label by its wording. */
  missing: ReadonlyArray<MissingPortalText>
  /** The language that stands in for a missing text. */
  fallbackLocale: GuestLocale
}>

/** The context a check is worded in: its own language's gaps and the language that stands in. */
export function reviewCheckContext(
  languages: readonly ReviewLanguageRow[],
  locale: GuestLocale | null,
): ReviewCheckContext {
  return {
    missing: languages.find((row) => row.locale === locale)?.missing ?? [],
    fallbackLocale:
      languages.find((row) => row.isFallback)?.locale ?? languages[0]?.locale ?? 'en',
  }
}

const CAN_PUBLISH_NOTE = 'You can publish without it.'

/** Where a photo description is written, and how to add a language that has no field for it. */
function photoNote(language: string | null): string {
  const addField =
    language === null
      ? 'No field for this language? Add it'
      : `No ${language} field? Add ${language}`
  return `You can still publish. The photo description is in ${PORTAL_EDITOR_SECTION_LABELS.look}, or Property look for a shared photo. ${addField} under “Languages offered by default”.`
}

const isLinkKey = (key: string): boolean => key.startsWith('link:')

const linkLabelOf = (
  key: string,
  missing: ReadonlyArray<MissingPortalText>,
): string | null => missing.find((text) => text.key === key)?.linkLabel ?? null

/** "1 label missing", "2 texts missing": labels only when every text is a link label. */
function countMissing(keys: readonly string[]): string {
  return keys.every(isLinkKey)
    ? `${plural(keys.length, 'label', 'labels')} missing`
    : `${plural(keys.length, 'text', 'texts')} missing`
}

/** How many texts are named one by one before the rest are only counted. */
const NAMED_TEXTS = 3

type Wording = 'read' | 'needed'

/** One missing text in words: what a guest reads ("‘Spa’") or what publishing needs ("the label for ‘Spa’"). */
function textPhrase(key: string, wording: Wording, context: ReviewCheckContext): Phrase {
  if (key === 'title') return [plain('the welcome line')]
  if (key === 'shortDescription') return [plain('the link preview')]
  if (key === 'heroAlt') return [plain('the photo description')]
  const label = linkLabelOf(key, context.missing)
  if (label === null) return [plain('a link label')]
  return wording === 'read'
    ? [quoted(label, context.fallbackLocale)]
    : [plain('the label for '), quoted(label, context.fallbackLocale)]
}

/** The texts a finding names, one by one, or counted when there are many. */
function textsPhrase(
  keys: readonly string[],
  wording: Wording,
  context: ReviewCheckContext,
): Phrase {
  if (keys.length > NAMED_TEXTS) {
    return [
      plain(keys.every(isLinkKey) ? `${keys.length} labels` : `${keys.length} texts`),
    ]
  }
  return joinPhrases(keys.map((key) => textPhrase(key, wording, context)))
}

/** The section where a missing text is written. */
const sectionOfKeys = (keys: readonly string[]): PortalEditorSection =>
  keys.every(isLinkKey) ? 'linktree' : 'welcome'

const languageTitle = (locale: GuestLocale | null, rest: string): Phrase =>
  locale === null ? [plain(rest)] : [nativeLanguage(locale), plain(` · ${rest}`)]

const PASSED_TITLE: Readonly<Record<ReviewCheck['code'], string>> = {
  property_available: 'The property is active',
  google_destination: 'Google link verified',
  responsible_manager: 'A manager is responsible',
  public_address: 'The address works',
  primary_text: 'Every required text is written',
  language_packs: 'Every language is ready',
  time_zone: 'The property’s time zone is valid',
  personal_portal_name_private: 'Staff names stay private',
  omitted_links: 'Every customer link has an approved address',
  copied_text: 'Every text is written in every language',
}

const PRIVATE_FIELDS: Record<
  NonNullable<ReviewCheck['privateField']>,
  readonly [string, PortalEditorSection]
> = {
  wordmark: ['the short name', 'look'],
  heroAlt: ['the photo description', 'look'],
  title: ['the welcome line', 'welcome'],
  shortDescription: ['the link preview', 'welcome'],
  linktreeTitle: ['the customer links heading', 'linktree'],
  label: ['a link label', 'linktree'],
  line: ['a link description', 'linktree'],
  headline: ['the heading', 'welcome'],
  subline: ['the description', 'welcome'],
  text: ['the customer wording', 'welcome'],
}

type Finding = Readonly<{
  title: Phrase
  detail: Phrase | null
  note?: string
  fix: ReviewFixTarget | null
}>

const finding = (
  title: string,
  detail: string | null,
  fix: ReviewFixTarget | null = null,
): Finding => ({
  title: [plain(title)],
  detail: detail === null ? null : [plain(detail)],
  fix,
})

function blockedFinding(check: ReviewCheck, context: ReviewCheckContext): Finding {
  const { locale, keys } = check
  switch (check.code) {
    case 'property_available':
      return finding(
        'The property is unavailable',
        'Publishing waits until the property is active again.',
      )
    case 'google_destination':
      return finding(
        'No verified Google link',
        'Customers cannot continue to Google until the property’s Google link is connected and refreshed.',
      )
    case 'responsible_manager':
      return finding(
        'No one is responsible for this portal',
        'Assign a responsible manager so updates and feedback have an owner.',
        { tab: 'page', section: 'responsible' },
      )
    case 'public_address':
      return finding(
        'No working code',
        'Make a code on the Share tab so customers have an address to open.',
        { tab: 'share' },
      )
    case 'primary_text':
      return {
        title: languageTitle(locale, countMissing(keys) + '.'),
        detail: [
          plain('Publishing needs '),
          ...textsPhrase(keys, 'needed', context),
          plain(` in ${locale === null ? 'this language' : englishLanguage(locale)}.`),
        ],
        fix: { tab: 'page', section: sectionOfKeys(keys) },
      }
    case 'language_packs':
      return {
        title:
          locale === null
            ? [plain('A language has no customer wording yet')]
            : [nativeLanguage(locale), plain(' has no customer wording yet')],
        detail: [plain('Remove it from the portal’s languages to publish.')],
        fix: { tab: 'page', section: 'languages' },
      }
    case 'time_zone':
      return finding(
        'The property’s time zone is not valid',
        'Set the property’s time zone in its settings, then publish.',
      )
    case 'personal_portal_name_private': {
      const [field, section] = PRIVATE_FIELDS[check.privateField ?? 'text']
      return finding(
        'A staff name appears in ' + field,
        'Remove any word that matches part of the staff name, even if it is an ordinary word.',
        { tab: 'page', section },
      )
    }
    case 'omitted_links':
    case 'copied_text':
      return warningFinding(check, context)
  }
}

function warningFinding(check: ReviewCheck, context: ReviewCheckContext): Finding {
  if (check.code === 'omitted_links') {
    const labels = check.omittedLabels ?? []
    const single = labels.length === 1
    const links = labels.flatMap((label) =>
      label ? [[quoted(label, context.fallbackLocale)]] : [],
    )
    const hidden = labels.length - links.length
    if (links.length === 0) links.push([plain(single ? 'This link' : 'These links')])
    else if (hidden) links.push([plain(plural(hidden, 'other link', 'other links'))])
    return {
      title: [
        plain(
          plural(labels.length, 'customer link', 'customer links') + ' will be left out',
        ),
      ],
      detail: [
        ...joinPhrases(links),
        plain(single ? ' needs an approved address.' : ' need approved addresses.'),
      ],
      note: single
        ? 'Change the address in Customer links, then publish to include this link.'
        : 'Change the addresses in Customer links, then publish to include these links.',
      fix: { tab: 'page', section: 'linktree' },
    }
  }
  const { locale, keys } = check
  const language = locale === null ? null : englishLanguage(locale)
  const guests = language === null ? 'Customers' : `${language} customers`
  // Languages lists wording and link labels, but not photo descriptions.
  const hasPhoto = keys.includes('heroAlt')
  const photoOnly = hasPhoto && keys.length === 1
  return {
    title: languageTitle(locale, countMissing(keys) + '.'),
    detail: [
      plain(`${guests} see `),
      ...textsPhrase(keys, 'read', context),
      plain(` in ${englishLanguage(context.fallbackLocale)}.`),
    ],
    note: hasPhoto ? photoNote(language) : CAN_PUBLISH_NOTE,
    fix: { tab: 'page', section: photoOnly ? 'look' : 'languages' },
  }
}

/** One check as a sentence, with where to fix it and, for a warning, that publishing can go on. */
export function describeReviewCheck(
  check: ReviewCheck,
  context: ReviewCheckContext,
): ReviewCheckLine {
  const id = `${check.code}:${check.locale ?? 'portal'}`
  if (check.status === 'passed') {
    return {
      id,
      status: 'passed',
      title: [plain(PASSED_TITLE[check.code])],
      detail: null,
      note: null,
      fix: null,
      fixer: null,
    }
  }
  const found =
    check.status === 'warning'
      ? warningFinding(check, context)
      : blockedFinding(check, context)
  return {
    id,
    status: check.status,
    ...found,
    fixer: fixerOf(check, found.fix),
    note: found.note ?? null,
  }
}

/** The names of the first two checks, lower-cased except for a name that starts with one. */
const lowerFirst = (text: string): string =>
  text.startsWith('Google') ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`

const plainText = (phrase: Phrase): string => phrase.map((piece) => piece.text).join('')

/**
 * "6 checks passed · Google link verified, the address works and more": how many
 * gates passed and a taste of which; null when none did.
 */
export function summarizePassedChecks(passed: readonly ReviewCheckLine[]): string | null {
  if (passed.length === 0) return null
  const named = passed.slice(0, 2).map((line) => lowerFirst(plainText(line.title)))
  const list = named.join(passed.length > 2 ? ', ' : ' and ')
  const tail = passed.length > 2 ? ' and more' : ''
  return `${plural(passed.length, 'check', 'checks')} passed · ${list}${tail}`
}

export type FixPerson = Readonly<{ userId: string; name: string }>

/** How many people are named before the rest are only counted. */
const NAMED_PEOPLE = 3

/**
 * "Georgi Ivanov, Eli Petrova or Ana Koleva": people to turn to, as one phrase.
 * A long list names the first few and counts the rest. Null for no one.
 */
export function joinPeopleNames(names: readonly string[]): string | null {
  if (names.length === 0) return null
  if (names.length <= NAMED_PEOPLE) {
    const last = names[names.length - 1]
    return names.length === 1
      ? (last ?? null)
      : `${names.slice(0, -1).join(', ')} or ${last}`
  }
  return `${names.slice(0, NAMED_PEOPLE).join(', ')} or ${names.length - NAMED_PEOPLE} more`
}

/**
 * "you or Georgi Ivanov": who can put a check right. The viewer comes first and
 * is "you"; a long list names the first few and counts the rest. Null when no
 * one is known.
 */
export function describeWhoCanFix(
  viewerId: string,
  people: readonly FixPerson[],
): string | null {
  const viewer = people.filter((person) => person.userId === viewerId)
  const others = people.filter((person) => person.userId !== viewerId)
  return joinPeopleNames([
    ...viewer.map(() => 'you'),
    ...others.map((person) => person.name),
  ])
}

/**
 * The line under a finding about who can fix it: the responsible managers for a
 * Portal's own checks (nothing when none is known), an account admin for a
 * Property-level gate, and nothing for a check that passed.
 */
export function describeFixerLine(
  fixer: ReviewFixer | null,
  whoCanFix: string | null,
): string | null {
  if (fixer === 'account_admin') return 'An account admin can fix this'
  if (fixer === 'portal_managers' && whoCanFix !== null)
    return `Who can fix: ${whoCanFix}`
  return null
}

/** The link that opens a fix: its words, and the route search that gets there. */
export function describeFixLink(fix: ReviewFixTarget): Readonly<{
  label: string
  search: ReviewFixTarget
}> {
  return {
    label: `Open ${fix.tab === 'share' ? 'Share' : PORTAL_EDITOR_SECTION_LABELS[fix.section]}`,
    search: fix,
  }
}

/**
 * The people a manager can turn to about a Portal: its responsible managers, or
 * when no one is yet, the managers who could be made responsible. A person the
 * member list cannot name is left out rather than shown as an identifier.
 */
export function resolveFixPeople(
  state: Pick<PortalResponsibleManagerState, 'assignments' | 'eligibleManagers'>,
  members: readonly Pick<ResponsibleManagerMember, 'userId' | 'name'>[],
): readonly FixPerson[] {
  const ids =
    state.assignments.length > 0
      ? state.assignments.map((assignment) => assignment.userId)
      : state.eligibleManagers.map((manager) => manager.userId)
  return ids.flatMap((userId) => {
    const member = members.find((candidate) => candidate.userId === userId)
    return member === undefined ? [] : [{ userId, name: member.name }]
  })
}
