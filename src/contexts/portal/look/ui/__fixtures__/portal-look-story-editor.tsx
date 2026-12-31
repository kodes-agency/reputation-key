import { useMemo, useState, useSyncExternalStore } from 'react'
import type { Meta } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { Button } from '#/components/ui/button'
import type { PortalLookView } from '#/contexts/portal/application/portal-management-contracts'
import { PortalEditor } from '#/contexts/portal/editor/ui/portal-editor'
import { PortalDraftAutosaveProvider } from '#/contexts/portal/editor/ui/portal-draft-autosave-context'
import { PortalDraftSaveStatus } from '#/contexts/portal/editor/ui/portal-draft-save-status'
import type { PortalImageUploader } from '#/contexts/portal/look/ui/portal-media/upload-portal-image'

import { uploadingTo } from '../property-look-page-fixtures'
import {
  createLookStore,
  lookResources,
  storedLookActions,
  FOLLOWS_EVERYTHING,
  OWN_PHOTO_ASSET,
} from './portal-look-story-data'
type StoryProps = Readonly<{
  look: PortalLookView | null
  /** A later read after another editor saved, delivered to this mounted tab. */
  refreshedLook?: PortalLookView
  section?: 'look' | 'rating'
  siblingPortalCount?: number
  canManage?: boolean
  archived?: boolean
  /** Every write the section makes, as it was sent. */
  onWrite: (input: unknown) => void
  uploadImage?: PortalImageUploader
}>

/** The editor on the Look section, the writes applied to the look the story holds. */
export function LookInTheEditor({
  look: initial,
  refreshedLook,
  onWrite,
  uploadImage,
  section = 'look',
  ...rest
}: StoryProps) {
  const [store] = useState(() => createLookStore(initial))
  const look = useSyncExternalStore(store.subscribe, store.get)
  const [skipPrivateRating, setSkipPrivateRating] = useState(false)
  const actions = useMemo(
    () => storedLookActions(store, onWrite, uploadImage),
    [store, onWrite, uploadImage],
  )
  return (
    <div>
      <div className="flex justify-end border-b px-4 py-2" data-testid="save-status">
        {refreshedLook && (
          <Button
            onClick={() =>
              store.set({ ...refreshedLook, lookVersion: (look?.lookVersion ?? 0) + 1 })
            }
          >
            Refresh portal
          </Button>
        )}
        <PortalDraftSaveStatus />
      </div>
      <PortalEditor
        resources={lookResources({
          look,
          actions,
          skipPrivateRating,
          setSkipPrivateRating,
          ...rest,
        })}
        requestedSection={section}
      />
    </div>
  )
}

export const lookEditorOptions = {
  component: LookInTheEditor,
  // The editor's sections are a list, with their summaries, from an 80rem container.
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'desktopManager' } },
  decorators: [
    (Story) => (
      <PortalDraftAutosaveProvider>
        <Story />
      </PortalDraftAutosaveProvider>
    ),
  ],
  args: {
    look: FOLLOWS_EVERYTHING,
    onWrite: fn(),
    uploadImage: uploadingTo(OWN_PHOTO_ASSET),
  },
} satisfies Meta<typeof LookInTheEditor>
