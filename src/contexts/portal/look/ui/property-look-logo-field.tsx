// The logo's row in "Name and logo" (round-4 admin board 09): the logo on a dark
// swatch (it is a light logo, made for the dark page), and the buttons to upload,
// replace or remove it. Without a logo the section says what one is for; with one,
// guest pages show it in place of the wordmark.
import { useState } from 'react'
import { ImagePlus } from 'lucide-react'
import type { PropertyLookLogo } from '#/contexts/portal/application/portal-management-contracts'
import { Button } from '#/components/ui/button'
import type { PortalImageUploader } from '#/contexts/portal/look/ui/portal-media/upload-portal-image'
import { LazyPropertyLookLogoDialog } from './property-look-lazy-dialogs'
import { PropertyLookMediaActions } from './property-look-media-actions'

export type PropertyLookLogoControls = Readonly<{
  propertyId: string
  propertyName: string
  logo: PropertyLookLogo | null
  /** An Account Admin with Portals writes on; anyone else sees the logo only. */
  canEdit: boolean
  /** Puts an uploaded logo on the look, or takes it off with null. A refusal is thrown. */
  onSave: (assetId: string | null) => Promise<void>
  upload?: PortalImageUploader
  /**
   * Words that name whose pages the logo changes. The Property's pages unless a
   * caller (a portal's own name and logo) says otherwise.
   */
  copy?: Readonly<{
    /** Under the empty field: what the logo replaces. */
    replaces?: string
    /** The dialog's description. */
    dialogDescription?: string
    /** The dialog foot's line on when live pages change. */
    footerNote?: string
  }>
}>

const REPLACES_EVERY_PAGE = 'It replaces the short name on every customer page.'

const LOGO_REMOVAL = {
  title: 'Remove the logo?',
  description:
    'Pages will show the short name again. You’ll need the file again to put the logo back.',
  confirmLabel: 'Remove logo',
  cancelLabel: 'Keep logo',
} as const

export function PropertyLookLogoField({
  logo: controls,
}: Readonly<{ logo: PropertyLookLogoControls }>) {
  const [isOpen, setIsOpen] = useState(false)
  const { logo, canEdit } = controls

  return (
    <div className="space-y-2">
      {logo ? (
        <div className="flex flex-wrap items-center gap-4">
          {/* A dark-theme scope in either app theme: the guest page draws the logo on a dark header. */}
          <div className="dark grid h-16 min-w-32 place-items-center rounded-md bg-card px-4">
            <img
              src={logo.url}
              alt={`${controls.propertyName} logo`}
              width={logo.width}
              height={logo.height}
              className="w-auto max-w-40 object-contain"
              style={{ maxHeight: 40 }}
            />
          </div>
          {canEdit ? (
            <div className="space-y-2">
              <PropertyLookMediaActions
                replaceLabel="Replace logo"
                removeLabel="Remove logo"
                removal={{ ...LOGO_REMOVAL, run: () => controls.onSave(null) }}
                onReplace={() => setIsOpen(true)}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            A light logo, best as a PNG or WebP with a transparent background (a JPEG
            keeps its own background). {controls.copy?.replaces ?? REPLACES_EVERY_PAGE}
          </p>
          {canEdit ? (
            <Button type="button" variant="outline" onClick={() => setIsOpen(true)}>
              <ImagePlus aria-hidden /> Upload logo
            </Button>
          ) : null}
        </div>
      )}
      {canEdit ? (
        <LazyPropertyLookLogoDialog
          open={isOpen}
          onOpenChange={setIsOpen}
          propertyId={controls.propertyId}
          propertyName={controls.propertyName}
          hasLogo={logo !== null}
          onSave={async (assetId) => controls.onSave(assetId)}
          description={controls.copy?.dialogDescription}
          footerNote={controls.copy?.footerNote}
          {...(controls.upload ? { upload: controls.upload } : {})}
        />
      ) : null}
    </div>
  )
}
