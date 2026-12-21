// Browser stub for #/contexts/ai/server/reply-suggestion-stream.
//
// use-reply-actions.ts loads the stream server function with a dynamic import so
// it stays out of first paint. In the Storybook Vite build the real module would
// leak @tanstack/start-server-core (createServerFn and #/composition), like
// #/contexts/reputation/server/reply, so it is aliased here (see
// .storybook/main.ts). Lazy client transport must never load composition or
// Node's server runtime in stories.
//
// One endpoint, two wire formats, told apart by the request body:
//
// - v3 (`{ v: 3, kind, ... }`, `#/shared/reply/draft-session`). The command must
//   pass the shared strict schema, as the real validator requires; otherwise the
//   call rejects and nothing is answered. Unscripted, the owner answers the
//   command's own subscriber with one `unavailable` control frame: the one
//   answer that needs nothing from the review. A story about what a draft
//   ANSWERS plays the live owner with `scriptDraftChannel` and writes the
//   `{v:3,sequence,event}` frames the endpoint writes, so it drives the real
//   browser channel (`draft-preview-channel.ts`) rather than a copy of it.
// - v2 (the legacy `DraftStreamRequest`). Unscripted it answers a provider
//   outage (`refused`). Only an explicit `scriptReplySuggestionStreamV2` fixture
//   can still answer the old `done` result with a `provenanceToken`.
import type { ReplyDraftingStreamEvent } from '#/contexts/ai/server/reply-progress-stream.server'
import type { DraftStreamRequest } from '#/components/inbox/reply-draft-stream'
import {
  draftCommandSchema,
  type DraftCommand,
  type DraftEvent,
  type DraftStreamFrame,
} from '#/shared/reply/draft-session'

export type LegacyStreamInput = Readonly<{
  data: DraftStreamRequest
  signal?: AbortSignal
}>
export type DraftChannelInput = Readonly<{ data: DraftCommand; signal?: AbortSignal }>
type Answer<Input> = (input: Input) => Response | Promise<Response>

const NDJSON_HEADERS = {
  'Content-Type': 'application/x-ndjson',
  'Cache-Control': 'private, no-store, max-age=0',
} as const

const lineOf = (value: unknown): string =>
  `${typeof value === 'string' ? value : JSON.stringify(value)}\n`

/** The v2 wire format: one JSON event per line. Explicit legacy fixtures only. */
export function draftStreamResponseV2(
  events: ReadonlyArray<ReplyDraftingStreamEvent>,
): Response {
  return new Response(events.map(lineOf).join(''), { headers: NDJSON_HEADERS })
}

/** Numbers v3 events in the order the owner writes them, from `first`. */
export function draftChannelFrames(
  events: ReadonlyArray<DraftEvent>,
  first = 1,
): DraftStreamFrame[] {
  return events.map((event, index) => ({ v: 3, sequence: first + index, event }))
}

/**
 * The v3 wire format: every line LF-terminated. A string is written as it is,
 * so a story can send a line the browser channel must refuse.
 */
export function draftChannelResponse(
  lines: ReadonlyArray<DraftStreamFrame | string>,
): Response {
  return new Response(lines.map(lineOf).join(''), { headers: NDJSON_HEADERS })
}

/** The owner's default: this subscriber is told nothing can be prepared. */
export function draftChannelUnavailable(command: DraftCommand): Response {
  return draftChannelResponse(
    draftChannelFrames([
      {
        status: 'control',
        nonce: command.nonce,
        generation: command.generation,
        state: 'unavailable',
      },
    ]),
  )
}

const refusedV2: Answer<LegacyStreamInput> = () =>
  draftStreamResponseV2([
    {
      sequence: 1,
      step: 'refused',
      reason: 'provider_unavailable',
      retryAfterEpochMillis: null,
    },
  ])
const unavailableV3: Answer<DraftChannelInput> = ({ data }) =>
  draftChannelUnavailable(data)

let scriptedV2: Answer<LegacyStreamInput> | null = null
let scriptedV3: Answer<DraftChannelInput> | null = null

/**
 * Script what the legacy v2 endpoint answers. Returns the function that puts
 * the default back: a story's `beforeEach` returns it, so the script ends with
 * the story.
 */
export function scriptReplySuggestionStreamV2(
  answer: Answer<LegacyStreamInput>,
): () => void {
  scriptedV2 = answer
  return () => {
    if (scriptedV2 === answer) scriptedV2 = null
  }
}

/** Script the v3 live owner for one story; returns the reset, like the v2 script. */
export function scriptDraftChannel(answer: Answer<DraftChannelInput>): () => void {
  scriptedV3 = answer
  return () => {
    if (scriptedV3 === answer) scriptedV3 = null
  }
}

const isVersioned = (data: unknown): boolean =>
  typeof data === 'object' && data !== null && 'v' in data

export async function generateReplySuggestionStreamFn(
  input: LegacyStreamInput | Readonly<{ data: unknown; signal?: AbortSignal }>,
): Promise<Response> {
  if (!isVersioned(input.data))
    return (scriptedV2 ?? refusedV2)(input as LegacyStreamInput)
  const command = draftCommandSchema.safeParse(input.data)
  if (!command.success) throw new Error('Invalid draft command')
  return (scriptedV3 ?? unavailableV3)({ data: command.data, signal: input.signal })
}
