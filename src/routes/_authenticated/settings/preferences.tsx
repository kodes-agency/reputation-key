import { getProductUpdatesClient } from '../-product-updates-client'
import { createFileRoute } from '@tanstack/react-router'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { ProductUpdatePreferences } from '#/contexts/identity/updates/ui/product-update-preferences'
import { PreferencesSettingsPage } from '#/contexts/identity/members/ui/preferences-settings-page'

export const Route = createFileRoute('/_authenticated/settings/preferences')({
  staticData: { page: { title: 'Preferences', tier: 'narrow', under: 'settings' } },
  component: PreferencesSettings,
})

function PreferencesSettings() {
  return (
    <>
      <PageHeader
        title="Preferences"
        description="Choose how Reputation Key looks on this device."
        breadcrumbs={trailCrumbs('settings', {}, 'Preferences')}
      />
      <PreferencesSettingsPage
        productUpdates={<ProductUpdatePreferences getClient={getProductUpdatesClient} />}
      />
    </>
  )
}
