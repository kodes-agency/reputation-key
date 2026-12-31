import {
  Building2,
  Users,
  Unplug,
  MessageSquareReply,
  BrainCircuit,
  Timer,
  Archive,
} from 'lucide-react'
import { linkOptions } from '@tanstack/react-router'
import type { SectionNavItem } from '#/components/ui/section-nav-types'
import type {
  PropertySettingsSection,
  PropertySettingsSectionKey,
} from './property-settings-sections'

const SECTION_ICON = {
  profile: Building2,
  google: Unplug,
  replies: MessageSquareReply,
  ai: BrainCircuit,
  people: Users,
  targets: Timer,
  danger: Archive,
}

const SECTION_PATH = {
  profile: '/properties/$propertyId/settings/profile',
  google: '/properties/$propertyId/settings/google',
  replies: '/properties/$propertyId/settings/replies',
  ai: '/properties/$propertyId/settings/ai',
  people: '/properties/$propertyId/people',
  targets: '/properties/$propertyId/settings/targets',
  danger: '/properties/$propertyId/settings/danger',
} as const satisfies Record<PropertySettingsSectionKey, string>

/** The workspace menu groups these links under the open property's name. */
export function propertySettingsNavItems(
  propertyId: string,
  sections: ReadonlyArray<PropertySettingsSection>,
): ReadonlyArray<SectionNavItem> {
  return sections.map((section) => ({
    key: section.key,
    icon: SECTION_ICON[section.key],
    // Checked against the routes, which a plain `to: string` would not be.
    ...linkOptions({ to: SECTION_PATH[section.key], params: { propertyId } }),
    label: section.label,
    summary: section.description,
    ...(section.key === 'danger' ? { group: 'danger' } : {}),
  }))
}
