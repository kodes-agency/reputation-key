// Review context — reply draft & submit server functions (split from reply.ts)

import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { reviewId } from '#/shared/domain/ids'
import {
  approveReplyDto,
  submitReplyDto,
  draftCommandDto,
  editCommandDto,
} from './reply-read'
import { reviewedReferences, runReplyCommand } from './reply-command'

// ── draftReply ───────────────────────────────────────────────────────

export const draftReplyFn = createServerFn({ method: 'POST' })
  .validator(draftCommandDto)
  .handler(
    tracedHandler(
      async ({ data }) => {
        setResponseHeader('Cache-Control', 'private, no-store, max-age=0')
        setResponseHeader('Pragma', 'no-cache')
        setResponseHeader('Expires', '0')
        return runReplyCommand(async (reply, ctx) => {
          if ('kind' in data) return reply.deliver(data, ctx)
          return reply.draft(
            {
              reviewId: reviewId(data.reviewId),
              text: data.text,
              expectedReply: data.expectedReply,
              replyLanguageTag: data.replyLanguageTag,
              provenanceToken: data.provenanceToken,
              measurementGenerationId: data.measurementGenerationId,
            },
            ctx,
          )
        })
      },
      'POST',
      'review.draftReply',
    ),
  )

// ── submitReply ──────────────────────────────────────────────────────

export const submitReplyFn = createServerFn({ method: 'POST' })
  .validator(submitReplyDto)
  .handler(
    tracedHandler(
      async ({ data }) =>
        runReplyCommand((reply, ctx) =>
          reply.submit(
            {
              reviewId: reviewId(data.reviewId),
              measurement: data.measurement,
              ...reviewedReferences(data),
            },
            ctx,
          ),
        ),
      'POST',
      'review.submitReply',
    ),
  )

// ── approveReply ─────────────────────────────────────────────────────

export const approveReplyFn = createServerFn({ method: 'POST' })
  .validator(approveReplyDto)
  .handler(
    tracedHandler(
      async ({ data }) =>
        runReplyCommand((reply, ctx) =>
          reply.approve(
            {
              reviewId: reviewId(data.reviewId),
              ...reviewedReferences(data),
            },
            ctx,
          ),
        ),
      'POST',
      'review.approveReply',
    ),
  )

// ── editPublishedReply ───────────────────────────────────────────────
// Edit-and-republish: edit a published reply's text and republish through the
// durable publication machine (the GBP reply update is an upsert — no
// duplicate is possible). Mirrors approveReplyFn's permission and error shape.

export const editPublishedReplyFn = createServerFn({ method: 'POST' })
  .validator(editCommandDto)
  .handler(
    tracedHandler(
      async ({ data }) => {
        setResponseHeader('Cache-Control', 'private, no-store, max-age=0')
        return runReplyCommand(async (reply, ctx) => {
          if ('kind' in data) {
            if (data.kind === 'preview_edit') return reply.inspectEdit(data, ctx)
            return reply.editPublished(
              {
                reviewId: reviewId(data.reviewId),
                text: data.reviewedResult,
                reviewed: data,
              },
              ctx,
            )
          }
          return reply.editPublished(
            {
              reviewId: reviewId(data.reviewId),
              text: data.text,
              expectedRemovalRevision: data.expectedRemovalRevision,
            },
            ctx,
          )
        })
      },
      'POST',
      'review.editPublishedReply',
    ),
  )
