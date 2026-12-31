import type { ReactNode } from 'react'
import { ThemeModeControl } from '#/components/layout/theme-mode-control'

export function PreferencesSettingsPage({
  productUpdates,
}: Readonly<{ productUpdates?: ReactNode }>) {
  return (
    <div className="space-y-6">
      <ThemeModeControl previews />
      <p className="text-sm text-muted-foreground">
        System follows the light or dark setting on this device.
      </p>
      {productUpdates}
    </div>
  )
}
