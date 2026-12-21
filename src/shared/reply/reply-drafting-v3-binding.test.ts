import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { ZodError } from 'zod/v4'
import { describe, expect, it } from 'vitest'
import { stageRequest, moneyOutput } from '../ai-gateway/reply-stage.test-fixtures'
import { createSensitiveSourceLease } from '../ai-provider-control/source-lease'
import type { AiGatewayRequest } from '../ai-gateway/ai-gateway-transport-contract'
import {
  trialPublicKeys,
  trialService,
} from '../ai-provider-control/reply-stages.test-fixtures'
import {
  verifyAiReplyProvenance,
  digestRenderedReply,
  verifyReplyWriter,
  signReplyWriter,
} from './ai-reply-provenance'
import type { ReplyWriterAssembly } from './reply-drafting-v3-binding'

const sign = 'Maya, General Manager'
const email = 'billing@example.test'
const line = 'Please contact us at ' + email + '.'
const assembled = [moneyOutput.replyText, line, sign].join('\n\n')
function fixture(stage: 'write' | 'repair' = 'write', privacyMode = false) {
  const req = stageRequest(stage, undefined, undefined, privacyMode)
  req.internalSubjectId = randomUUID()
  const local: ReplyWriterAssembly = {
    googleConnectionId: randomUUID(),
    baseReply: null,
    targetKind: 'review_language',
    frame: {
      rendering: 'scenario-v1',
      scenario: 'money',
      topic: 'parking',
      tone: null,
      includeContact: null,
      shorter: null,
      override: null,
      effectiveDigest: 'd'.repeat(64),
      signerDigest: 'e'.repeat(64),
      versions: { account: 2, property: 4 },
      signer: { kind: 'directory', id: randomUUID(), revision: 2, form: 'all' },
      contact: { kind: 'directory', id: randomUUID(), revision: 1, form: 'en-Latn' },
      indices: { opening: 1, closing: -1, signOff: 0, contactSentence: 0, emoji: 0 },
    },
    parts: { greeting: null, contact: line, signature: sign, closing: null, emoji: null },
    privacyMode,
    emojiAllowed: false,
  }
  req.source.assembly = local
  return req
}
async function run(
  request: ReturnType<typeof fixture>,
  answer: unknown = moneyOutput,
  known = true,
) {
  const trial = trialService({ answer, known })
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  const copy = structuredClone(request)
  lease.attachSource(copy, (r) => r.source)
  const result = await trial.gateway.execute(lease, new AbortController().signal)
  expect(Object.values(copy.source).every((v) => v === null)).toBe(true)
  expect(trial.sent.join('')).not.toMatch(
    /Maya|General Manager|billing@example|signerDigest|effectiveDigest|googleConnectionId/u,
  )
  return result
}
describe('only a checked, assembled writer receives a v5 signature', () => {
  it.each(['write', 'repair'] as const)(
    'refuses a %s before dispatch when the local assembly uses a different privacy setting',
    async (stage) => {
      const request = fixture(stage)
      request.source.assembly!.privacyMode = true
      expect(await run(request)).toMatchObject({
        status: 'error',
        code: 'invalid_request',
      })
    },
  )
  it.each(['write', 'repair'] as const)(
    'signs a privacy-mode %s with matching assembly and local contact details',
    async (stage) => {
      const request = fixture(stage, true)
      const replyText =
        "We're sorry about the billing concern you describe. We would like to check it with our team."
      const outcome = await run(request, { ...moneyOutput, replyText })
      if (
        outcome.status !== 'success' ||
        !('innerProof' in outcome.result) ||
        !outcome.result.innerProof
      )
        throw Error('missing signature ' + JSON.stringify(outcome))
      expect(verifyReplyWriter(outcome.result.innerProof, trialPublicKeys)).toMatchObject(
        {
          operationId: request.operationId,
          renderedSuggestionDigest: digestRenderedReply(
            [replyText, line, sign].join('\n\n'),
          ),
        },
      )
    },
  )
  it.each(['write', 'repair'] as const)(
    'signs the complete %s, all dependencies and only its exact attempt',
    async (stage) => {
      const request = fixture(stage)
      const outcome = await run(request)
      if (
        outcome.status !== 'success' ||
        !('innerProof' in outcome.result) ||
        !outcome.result.innerProof
      )
        throw Error('missing signature ' + JSON.stringify(outcome))
      const token = outcome.result.innerProof
      const proof = verifyReplyWriter(token, trialPublicKeys)
      expect(proof).toMatchObject({
        version: 'reply-draft-v5',
        operationId: request.operationId,
        executionPermitId: request.permitId,
        executionAttempt: 1,
        reviewId: request.internalSubjectId,
        googleConnectionId: request.source.assembly!.googleConnectionId,
        renderedSuggestionDigest: digestRenderedReply(assembled),
        frame: request.source.assembly!.frame,
        writerOperationId:
          request.binding.replyDraftingV3!.repairParentOperationId ?? request.operationId,
        classificationId: request.binding.replyDraftingV3!.classifierOperationId,
        body: { start: 0, end: Array.from(moneyOutput.replyText).length },
      })
      expect(JSON.stringify(proof)).not.toMatch(
        /Maya|Manager|billing@example|parking charge|seriousRefs|avoidSpans|sentences/u,
      )
      expect(verifyAiReplyProvenance(token, trialPublicKeys)).toBeNull()
      expect(verifyReplyWriter(token + '=', trialPublicKeys)).toBeNull()
      expect(verifyReplyWriter(token, new Map())).toBeNull()
      expect(
        verifyReplyWriter(
          token,
          new Map([['trial', generateKeyPairSync('ed25519').publicKey]]),
        ),
      ).toBeNull()
      const other = generateKeyPairSync('ed25519')
      if (!proof) throw Error()
      for (const extra of [
        { guest: { id: randomUUID() } },
        { frame: { ...proof.frame, signer: null } },
        { executionAttempt: 2 },
        { body: { start: 0, end: 0 } },
        { classificationId: request.operationId },
        { concreteLanguageTag: 'en' },
        { tokenExpiresAtEpochMillis: proof.draftExpiresAtEpochMillis + 1 },
        { profileDigest: '0'.repeat(64) },
        // The earlier single-example offline candidate cannot certify this revision.
        {
          profileDigest:
            'a0940ebcf911ce9c5c93ebfa6e9628a31897ba33168af898bf753b0f17914454',
        },
      ]) {
        expect(() =>
          signReplyWriter({ ...proof, ...extra } as typeof proof, other.privateKey),
        ).toThrow(ZodError)
      }
    },
  )
  it('withholds on an unverified case or unsupported final assembly', async () => {
    const changed = fixture()
    changed.source.assembly!.frame.scenario = 'praise'
    expect(await run(changed)).toMatchObject({ status: 'error' })
    const invalid = fixture()
    invalid.source.assembly!.parts.signature = 'Invalid {name}'
    expect(await run(invalid)).toMatchObject({ status: 'error' })
    const noCost = await run(fixture(), moneyOutput, false)
    expect(noCost).toMatchObject({ status: 'error' })
    expect(noCost).not.toHaveProperty('innerProof')
  })
})
