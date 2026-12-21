import { parseCanonicalReplyLanguageTag } from '../ai-review-language-catalogue'
import {
  verifyReplyLanguageOutput,
  type ReplyLanguageDetector,
} from '../ai-reply-language-verifier'
import { AI_STRUCTURED_MARKER_DETECTORS_DIGEST } from '../ai-redaction/ai-structured-marker-detectors'
import { replyPayloadSafe } from '../ai-redaction/reply-input-redaction'
import type { BodyStyle } from '../reply-library/scenario-settings'
import type { ReplyRepairFault } from '../domain/reply-drafting-v3'
import {
  scanAiReplyOutput,
  AI_REPLY_OUTPUT_LEAKAGE_PROFILE_VERSION,
  AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST,
} from './ai-reply-output-leakage'
import { normalizeReplyDraftingV2Body } from './reply-drafting-v2-contract'
import { lintReplyBodyV3, repairableReplyBodyFaults } from './reply-body-v3-lint'
import { replyDraftingV3OutputSchema, draftingLanguage } from './reply-drafting-v3'
import { checkedReplyDecision, type ReplyScenarioSource } from './reply-scenario-request'
import type { WrittenScenario } from './reply-scenario'

type WriterCheck = Readonly<{
  source: ReplyScenarioSource
  languageCode: string
  decision: unknown
  override?: WrittenScenario
  style: BodyStyle
  countryCode: string
  identities: readonly string[]
  detector: ReplyLanguageDetector
  output: unknown
  stage: 'write' | 'repair'
  /** Health privacy mode, carried with the writer instructions. */
  privacy?: true
  /** A pest-control business, carried with the stage source. */
  pestControl?: true
}>
type Verdict =
  | Readonly<{ status: 'accepted'; body: string }>
  | Readonly<{ status: 'repair'; faults: readonly ReplyRepairFault[] }>
  | Readonly<{ status: 'refused' }>
/** `style`: every safety, privacy, relevance and language check passed and the
 * only hard findings are allowlisted repairable style faults, at either stage. */
type Judgement =
  | Readonly<{ status: 'accepted'; body: string }>
  | Readonly<{ status: 'style'; faults: readonly ReplyRepairFault[] }>
  | Readonly<{ status: 'refused' }>

const refused = { status: 'refused' } as const

/** Only the first writer may ask for its one repair; a failed repair is refused. */
export function acceptReplyWriter(input: WriterCheck): Verdict {
  const judged = judgeReplyWriter(input)
  if (judged.status !== 'style') return judged
  return input.stage === 'write' ? { status: 'repair', faults: judged.faults } : refused
}

/** Keep rejected text, references, matched terms and warnings inside this function.
 * The gateway alone reads a `style` judgement, in process, to mark a settled
 * failure that a checked local template may follow. */
export function judgeReplyWriter(input: WriterCheck): Judgement {
  const { source, languageCode, style } = input
  const pestControl = input.pestControl === true
  const checked = checkedReplyDecision(
    source,
    input.decision,
    input.override,
    pestControl,
  )
  const result = replyDraftingV3OutputSchema.safeParse(input.output)
  const target = parseCanonicalReplyLanguageTag(languageCode)
  const group = draftingLanguage(languageCode)
  if (
    !result.success ||
    !checked ||
    !target ||
    !group ||
    result.data.languageCode !== languageCode
  )
    return refused
  const body = normalizeReplyDraftingV2Body(result.data.replyText)
  const { primary, secondary, avoidSpans, pointCoverage } = checked.decision
  const { mainPoint } = result.data
  const permitted = new Set([...primary, ...secondary.flatMap((point) => point.refs)])
  if (
    !mainPoint.some((n) => primary.includes(n)) ||
    !mainPoint.every((n) => permitted.has(n)) ||
    !replyDraftingV3OutputSchema.safeParse({ ...result.data, replyText: body }).success
  )
    return refused

  if (
    scanAiReplyOutput({
      text: body,
      countryCode: input.countryCode,
      expectedProfileVersion: AI_REPLY_OUTPUT_LEAKAGE_PROFILE_VERSION,
      expectedProfileDigest: AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST,
      expectedDetectorProfileDigest: AI_STRUCTURED_MARKER_DETECTORS_DIGEST,
    }) !== 'safe' ||
    !replyPayloadSafe(body, input.identities) ||
    verifyReplyLanguageOutput(body, target, input.detector).status !== 'valid'
  )
    return refused

  const reviewText = source.sentences.map(({ text }) => text).join(' ')
  const findings = lintReplyBodyV3({
    body,
    language: group === 'en-Latn' ? 'en' : group === 'es-Latn' ? 'es' : 'bg',
    modelCase: checked.case,
    partial: pointCoverage !== 'complete',
    privacyMode: input.privacy === true,
    pestControl,
    rating: source.rating,
    minWords: style.length.min,
    maxWords: style.length.max,
    reviewText,
    reviewWordCount: reviewText.split(/\s+/u).filter(Boolean).length,
    avoidTerms: avoidSpans.map(({ sentence, start, end }) =>
      Array.from(source.sentences[sentence - 1]!.text)
        .slice(start, end)
        .join(''),
    ),
  })
  if (!findings.some((f) => f.severity === 'hard')) return { status: 'accepted', body }
  const faults = repairableReplyBodyFaults(findings)
  return faults ? { status: 'style', faults } : refused
}
