// The guest copy pack the preview prints in, loaded one language at a time (the
// same loader the guest page uses, so a pack is fetched only when it is shown).

import { useQuery } from '@tanstack/react-query'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import type { PortalPreview } from '#/contexts/portal/application/portal-management-contracts'
import { portalKeys } from '#/shared/queries/query-keys'
import { loadGuestPortalCopy } from '#/contexts/guest/page/ui/public-portal/language-packs/load-guest-copy'

/**
 * What the preview prints a language's fixed text in when that language has no
 * registered pack. A page in such a language cannot be published in the new
 * design, so no guest reads this: it only keeps the draft drawable, and the
 * stage says so.
 */
const FALLBACK_COPY_LOCALE: GuestLocale = 'en'

/** A selected language may be absent from another version of this portal. */
export function previewLocale(preview: PortalPreview | null, chosen: GuestLocale | null) {
  if (!preview) return FALLBACK_COPY_LOCALE
  return chosen !== null && preview.locales.includes(chosen)
    ? chosen
    : preview.primaryLocale
}

async function loadCopy(locale: GuestLocale) {
  try {
    return await loadGuestPortalCopy(locale)
  } catch {
    return await loadGuestPortalCopy(FALLBACK_COPY_LOCALE)
  }
}

export function usePreviewCopy(locale: GuestLocale) {
  return useQuery({
    queryKey: portalKeys.previewCopy(locale),
    queryFn: () => loadCopy(locale),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  })
}
