import {
  draftResultSchema,
  type DraftAttachment,
  type DraftEvent,
  type DraftControl,
  type DraftCommand,
} from '#/shared/reply/draft-session'
import {
  assertPreviewFits,
  DraftChannelError,
  type DraftPreviewChannel,
} from './draft-preview-channel'
import type { ReviewedEditorActions } from './reviewed-editor-actions'

/** One subscriber on the non-streaming transport. A template offer ends
 * the first POST, but leaves the subscriber's choice open on the server. */
export function openOrdinaryDraftChannel(
  ordinary: ReviewedEditorActions['ordinary'],
  attachment: DraftAttachment,
  receive: (event: DraftEvent) => void,
): DraftPreviewChannel {
  const controller = new AbortController()
  let closed = false
  let offered = false
  const { kind: _kind, ...base } = attachment
  const invalid = () => new DraftChannelError('malformed')
  function check(control: DraftControl) {
    if (control.nonce !== base.nonce || control.generation !== base.generation)
      throw invalid()
    return control
  }
  async function run(command: DraftCommand) {
    const raw = await ordinary(command, controller.signal)
    if (controller.signal.aborted) return
    const checked = draftResultSchema.safeParse(raw)
    if (!checked.success) throw invalid()
    const result = checked.data
    if (result.status === 'control') {
      check(result)
      if (result.state === 'template_available' && command.kind !== 'choose_template')
        offered = true
      else if (result.state !== 'unavailable' && result.state !== 'in_progress')
        throw invalid()
    } else if (result.status === 'writer_preview' || result.status === 'local_preview')
      assertPreviewFits(result, attachment)
    closed = !offered
    receive(result)
  }
  return {
    done: run(attachment),
    promote: async () => {
      const reply = await ordinary({ ...base, kind: 'promote' }, controller.signal)
      const checked = draftResultSchema.safeParse(reply)
      if (
        !checked.success ||
        checked.data.status !== 'control' ||
        !['promoted', 'in_progress', 'unavailable'].includes(checked.data.state)
      )
        throw invalid()
      return check(checked.data)
    },
    chooseTemplate: async () => {
      if (!offered || closed) throw new DraftChannelError('no_offer')
      offered = false
      await run({ ...base, kind: 'choose_template', position: 0 })
      return {
        status: 'control',
        state: 'in_progress',
        nonce: base.nonce,
        generation: base.generation,
      }
    },
    cancel: async () => {
      if (closed || controller.signal.aborted) return
      closed = true
      const request = ordinary({ ...base, kind: 'detach' }, AbortSignal.timeout(4000))
      controller.abort()
      await request.catch(() => undefined)
    },
  }
}
