import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import {
  pendingWriterSchema,
  writerEnvelope,
  type PendingWriter,
} from '#/shared/reply/writer-preview.server'
import type { ReplyWriterProof } from '#/shared/reply/reply-drafting-v3-binding'

type Prepared = Readonly<{
  editor: import('#/shared/reply/draft-session').DraftVersions
  proof: ReplyWriterProof
  restoreReceipt: string | null
}>
export function createWriterPreviewIssuer(
  deps: Readonly<{
    credentials: ReplyWebCredentials
    prepare: (input: PendingWriter, actor: AuthContext) => Promise<Prepared>
  }>,
) {
  const envelope = writerEnvelope(deps.credentials)
  return async function issueWriterPreview(input: PendingWriter, actor: AuthContext) {
    const checked = pendingWriterSchema.parse(input)
    const { proof, restoreReceipt, editor } = await deps.prepare(checked, actor)
    const issued = envelope.issue({
      scope: { organizationId: actor.organizationId, actorId: actor.userId },
      claims: { editor, innerProof: checked.innerProof, restoreReceipt },
      expiresAt: new Date(proof.tokenExpiresAtEpochMillis),
    })
    return {
      ...editor,
      status: 'writer_preview',
      scenario: proof.frame.scenario,
      languageTag: proof.concreteLanguageTag,
      text: checked.text,
      credential: issued.credential,
      expiresAt: issued.expiresAt.getTime(),
    } as const
  }
}
