import { propertyIdFromLocation } from '#/components/hooks/use-property-id'
import {
  activePropertySettingsSection,
  PROPERTY_SETTINGS_SECTIONS,
} from '#/contexts/property/profile/ui/settings/property-settings-sections'
import { NAV_LABEL } from './nav-labels'
import { ACCOUNT_SETTINGS_PAGE, phoneBack, type PageIdentity } from './page-identity'

/** The Members page's own condition for calling itself the team of all properties. */
export function isTeamForAll(
  pathname: string,
  propertyCount: number,
  canUpdateOrganization: boolean,
): boolean {
  return pathname === '/settings/members' && propertyCount > 1 && canUpdateOrganization
}

/**
 * What the bar says about the page on screen. Nothing here depends on the screen
 * width or on loaded page data, so the server draws the same words as the browser;
 * CSS picks between the phone ones and the computer ones.
 */
export function phoneBar({
  pathname,
  page,
  accounts,
  propertyCount,
  canUpdateOrganization,
}: Readonly<{
  pathname: string
  page: PageIdentity | undefined
  accounts: readonly Readonly<{ key: string; group: string }>[]
  propertyCount: number
  canUpdateOrganization: boolean
}>) {
  const isTeam = isTeamForAll(pathname, propertyCount, canUpdateOrganization)
  const sectionKey = activePropertySettingsSection(pathname)
  const section = PROPERTY_SETTINGS_SECTIONS.find(({ key }) => key === sectionKey)
  const account = accounts.find(({ key }) => key === pathname)
  // A property manager may open the Team page of all properties without a row for it.
  const unlisted = ACCOUNT_SETTINGS_PAGE.test(pathname) ? 'All properties' : undefined
  return {
    /** The computer bar's name for a settings page. */
    settingsTitle: isTeam ? NAV_LABEL.staff : NAV_LABEL.settings,
    phone: {
      title: isTeam
        ? NAV_LABEL.staff
        : (section?.label ?? page?.title ?? 'Page not found'),
      group: account?.group ?? unlisted,
      back: phoneBack(
        page?.under,
        pathname,
        propertyIdFromLocation(pathname, undefined) ?? undefined,
      ),
    },
  }
}
