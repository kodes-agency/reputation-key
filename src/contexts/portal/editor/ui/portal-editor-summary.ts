// The one quiet line under each section name in the editor's list — what a
// manager needs to know about a section without opening it. Pure and separate
// from the navigation so the words are pinned by a test, not by JSX.
import { LAYOUT_NAMES } from '../../look/ui/presentation-summary'
import { plural } from '#/shared/format/format'
import {
  hasPropertyWording,
  PROPERTY_LOOK_SOURCES,
  type PortalLookSources,
} from '#/contexts/portal/application/portal-management-contracts'
import { countHiddenLinks } from './link-tree/linktree-approval-rules'
import type { PortalGroupView } from '#/components/features/portal/portal-group/portal-group-types'
import type { PortalEditorResources } from './portal-editor-types'
import type { PortalEditorSection } from './portal-editor-sections'

export type PortalEditorSummaryInput = Readonly<{
  portalName: string
  privateFeedbackThreshold: number
  skipPrivateRating?: boolean
  /** Absent while the links are not loaded: the line stays blank rather than say "No links yet". */
  linkCount?: number
  /** Tiles guests cannot see because their address is not approved. */
  hiddenLinkCount?: number
  languageCount: number
  /** Texts missing across every language; absent while the coverage read is not known. */
  missingTextCount?: number
  /**
   * Offered languages the property has no wording in: this portal's own welcome
   * lines do not count there yet (and without it in the primary language the
   * portal cannot be published). Absent while the wording is not known.
   */
  languagesWithoutWording?: number
  layout?: keyof typeof LAYOUT_NAMES | null
  /** Which of the look groups the portal owns; absent: it follows the property look. */
  lookSources?: PortalLookSources
  /** The group's name, or null for a portal outside any group; absent while the groups are not loaded. */
  groupName?: string | null
  /** Full names of the responsible managers; absent while they are not loaded. */
  responsibleNames?: ReadonlyArray<string>
}>

export type PortalEditorSectionSummary = Readonly<{
  text: string
  /** Fixed by the product: shown with a lock, not something to edit. */
  locked: boolean
  /** Something the section needs, shown beside the line in the warning colour. */
  attention?: string
}>

// A hidden tile is named here as it is in the links list, so a manager who sees
// "1 hidden from customers" here finds the same words once the section opens.
function linktreeLine(linkCount: number, hiddenLinkCount: number): string {
  if (linkCount === 0) return 'No links yet'
  const line = plural(linkCount, 'link', 'links')
  return hiddenLinkCount > 0 ? `${line} · ${hiddenLinkCount} hidden from customers` : line
}

/**
 * What the Look line says: the property's look, or what the portal owns of it. A
 * photo the portal owns is "photo"; one it was told to go without is "no photo".
 * All three groups of its own is "Own look".
 */
export function lookSummaryOf(sources: PortalLookSources): string {
  const owned = [
    sources.photo === 'portal' ? 'photo' : null,
    sources.colours === 'portal' ? 'colors' : null,
    sources.identity === 'portal' ? 'name and logo' : null,
  ].filter((part): part is string => part !== null)
  if (sources.photo === 'none') return noPhotoLine(owned)
  if (owned.length === 0) return 'The property look'
  if (owned.length === 3) return 'Own look'
  // "photo, name and logo" reads as a list, "photo and colours" as a pair.
  const joined = owned.includes('name and logo') ? owned.join(', ') : owned.join(' and ')
  return `Own ${joined}`
}

/** A portal with no photo: alone it says so, beside other groups it lists them after it. */
function noPhotoLine(owned: readonly string[]): string {
  if (owned.length === 0) return 'No photo'
  if (owned.length === 2) return 'Own look'
  return `No photo, own ${owned.join(' and ')}`
}

function firstNames(names: ReadonlyArray<string>): string {
  const firsts = names
    .map((name) => name.trim().split(/\s+/u)[0] ?? '')
    .filter((first) => first !== '')
  return firsts.length === 0 ? 'No one assigned' : firsts.join(', ')
}

export function summarizePortalEditorSections(
  input: PortalEditorSummaryInput,
): Record<PortalEditorSection, PortalEditorSectionSummary> {
  const open = (text: string): PortalEditorSectionSummary => ({ text, locked: false })
  const fixed = (text: string): PortalEditorSectionSummary => ({ text, locked: true })
  return {
    look: open(
      input.layout
        ? LAYOUT_NAMES[input.layout] +
            (input.lookSources?.layout === 'portal' ? ', own layout' : ', from property')
        : lookSummaryOf(input.lookSources ?? PROPERTY_LOOK_SOURCES),
    ),
    welcome: {
      ...open(input.portalName.trim() === '' ? 'Untitled portal' : input.portalName),
      ...((input.languagesWithoutWording ?? 0) > 0
        ? { attention: languagesWithoutWordingLine(input.languagesWithoutWording ?? 0) }
        : {}),
    },
    rating: open(input.skipPrivateRating ? 'Google button only' : 'Rating, then Google'),
    'private-note': open(
      input.skipPrivateRating
        ? 'Skips rating'
        : `${input.privateFeedbackThreshold}★ or below`,
    ),
    linktree: open(
      input.linkCount === undefined
        ? ''
        : linktreeLine(input.linkCount, input.hiddenLinkCount ?? 0),
    ),
    footer: fixed('Privacy notice'),
    languages: {
      ...open(plural(input.languageCount, 'language', 'languages')),
      ...((input.missingTextCount ?? 0) > 0
        ? { attention: `${input.missingTextCount} missing` }
        : {}),
    },
    group: open(
      input.groupName === undefined ? '' : (input.groupName ?? 'Not in a group'),
    ),
    responsible: open(
      input.responsibleNames === undefined ? '' : firstNames(input.responsibleNames),
    ),
  }
}

/** "1 language without wording": says which kind of thing is missing, under "Welcome". */
function languagesWithoutWordingLine(count: number): string {
  return `${count} ${count === 1 ? 'language' : 'languages'} without wording`
}

/**
 * How many of the portal's languages the property has no wording in, from the
 * property's wording rows (`hasPropertyWording` decides what counts, as the
 * Welcome card and publishing do).
 */
export function countLanguagesWithoutWording(
  locales: ReadonlyArray<string>,
  content: ReadonlyArray<
    Readonly<{ locale: string; title: string; shortDescription: string }>
  >,
): number {
  return locales.filter(
    (locale) => !hasPropertyWording(content.find((row) => row.locale === locale)),
  ).length
}

/** The portal's languages, the primary first, each once. */
function portalLocales(portal: PortalEditorResources['portal']): string[] {
  const primary = portal.primaryGuestLocale ?? 'en'
  return [
    primary,
    ...(portal.additionalGuestLocales ?? []).filter((locale) => locale !== primary),
  ]
}

/** What the list's lines are made of, read from the editor's resources. */
export function portalEditorSummaryInput(
  resources: PortalEditorResources,
  groupName: string | null | undefined,
): PortalEditorSummaryInput {
  const { portal, portalExperience } = resources
  const locales = portalLocales(portal)
  return {
    portalName: portal.name,
    privateFeedbackThreshold: portal.privateFeedbackThreshold,
    skipPrivateRating: portal.skipPrivateRating,
    linkCount: resources.links?.length,
    hiddenLinkCount: resources.linktree
      ? countHiddenLinks(resources.linktree.links)
      : undefined,
    languageCount: locales.length,
    missingTextCount: resources.languageCoverage?.missingTotal,
    languagesWithoutWording: portalExperience
      ? countLanguagesWithoutWording(locales, portalExperience.content)
      : undefined,
    layout:
      portalExperience?.portalLook?.guestLayout ??
      portalExperience?.profile?.guestLayout ??
      (portalExperience?.portalLook?.ratingQuestion ||
      portalExperience?.profile?.ratingQuestion
        ? 'heritage'
        : null),
    lookSources: portalExperience?.portalLook?.sources,
    groupName,
    responsibleNames:
      resources.responsibleManagers && resources.responsibleManagerMembers
        ? responsibleManagerNames(
            resources.responsibleManagers.assignments,
            resources.responsibleManagerMembers,
          )
        : undefined,
  }
}

/** The group a portal is in, if any. A portal is in at most one group. */
export function findPortalGroup(
  groups: ReadonlyArray<PortalGroupView>,
  portalId: string,
): PortalGroupView | null {
  return groups.find((group) => group.portalIds.includes(portalId)) ?? null
}

/**
 * The responsible managers' names, in assignment order. An assignment whose
 * member is not in the list (removed from the organisation) is left out rather
 * than shown as an id.
 */
export function responsibleManagerNames(
  assignments: ReadonlyArray<Readonly<{ userId: string }>>,
  members: ReadonlyArray<Readonly<{ userId: string; name: string }>>,
): string[] {
  const nameById = new Map(members.map((member) => [member.userId, member.name]))
  return assignments.flatMap(({ userId }) => {
    const name = nameById.get(userId)
    return name === undefined ? [] : [name]
  })
}
