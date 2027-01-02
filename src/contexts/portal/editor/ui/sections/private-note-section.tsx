import { PortalEditorSectionFrame } from '../portal-editor-section-frame'
import { PortalPrivateNoteForm } from '../portal-private-note-form'
import type { PortalEditorSectionProps } from '../portal-editor-types'

export function PrivateNoteSection({ resources, canEdit }: PortalEditorSectionProps) {
  return (
    <PortalEditorSectionFrame
      section="private-note"
      description={
        resources.portal.skipPrivateRating
          ? 'Customers go straight to Google. To offer a private note, turn on private ratings in Rating & Google.'
          : 'Choose when to offer a private note to the team.'
      }
    >
      <PortalPrivateNoteForm
        section="private-note"
        portal={resources.portal}
        mutation={resources.autosaveUpdateMutation}
        disabled={!canEdit}
      />
    </PortalEditorSectionFrame>
  )
}
