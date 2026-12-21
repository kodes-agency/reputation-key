import { and, eq, gt, or, isNotNull, isNull, lte, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { properties, replyAiFrameReservations } from '#/shared/db/schema'
import { orderOptions, orderOpenings } from '#/shared/reply-library/reply-rotation'
import type { ReplyLibraryRepository } from './reply-library-repository.port.server'
import type { ReplyVoiceChoices } from '#/shared/reply/reply-drafting-v2-binding'

type ReservationInput = Parameters<ReplyLibraryRepository['reserveAiFrame']>[0]
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Field = 'closing' | 'signOff' | 'contactSentence' | 'emoji'
type UsageRow = Readonly<{
  choices: (ReplyVoiceChoices & { opening?: number }) | null
  usedAt: number
}>

function reservationScope(input: ReservationInput) {
  return [
    eq(replyAiFrameReservations.organizationId, input.organizationId),
    eq(replyAiFrameReservations.propertyId, input.propertyId),
    eq(replyAiFrameReservations.languageGroup, input.languageGroup),
    eq(replyAiFrameReservations.ratingBand, input.ratingBand),
    eq(replyAiFrameReservations.voiceDigest, input.voiceDigest),
  ]
}

async function generationUsage(
  tx: Tx,
  input: ReservationInput,
): Promise<readonly UsageRow[]> {
  await tx
    .delete(replyAiFrameReservations)
    .where(
      and(
        ...reservationScope(input),
        isNull(replyAiFrameReservations.adoptedAt),
        lte(
          replyAiFrameReservations.createdAt,
          new Date(input.nowEpochMillis - 15 * 60_000),
        ),
      ),
    )
  // Aggregate every eligible use, rather than truncating another band's history.
  return tx
    .select({
      choices: replyAiFrameReservations.choices,
      usedAt:
        sql<number>`max(extract(epoch from coalesce(${replyAiFrameReservations.adoptedAt}, ${replyAiFrameReservations.createdAt})) * 1000)`.mapWith(
          Number,
        ),
    })
    .from(replyAiFrameReservations)
    .where(
      and(
        ...reservationScope(input),
        or(
          isNotNull(replyAiFrameReservations.adoptedAt),
          gt(
            replyAiFrameReservations.createdAt,
            new Date(input.nowEpochMillis - 15 * 60_000),
          ),
        ),
      ),
    )
    .groupBy(replyAiFrameReservations.choices)
}

function chooseFrame(input: ReservationInput, rows: readonly UsageRow[]) {
  const usage = (field: Field) =>
    rows.flatMap((row) =>
      row.choices === null
        ? []
        : [{ key: String(row.choices[field]), usedAtEpochMillis: row.usedAt }],
    )
  const ordered = (field: Field) =>
    orderOptions(
      input.optionCounts[field],
      usage(field),
      `${input.generationSeed}:${field}`,
    )
  const openingCount = input.optionCounts.opening ?? 0
  const opening =
    openingCount > 0
      ? orderOpenings(
          openingCount,
          rows.flatMap((row) =>
            row.choices?.opening === undefined
              ? []
              : [{ key: String(row.choices.opening), usedAtEpochMillis: row.usedAt }],
          ),
          input.generationSeed + ':opening',
        )[0]
      : undefined
  const closingOrder = ordered('closing')
  return {
    closingOrder,
    choices: {
      ...(opening === undefined ? {} : { opening }),
      closing: closingOrder[0] ?? -1,
      signOff: input.keepSignOff ?? ordered('signOff')[0] ?? 0,
      contactSentence: ordered('contactSentence')[0] ?? 0,
      emoji: ordered('emoji')[0] ?? 0,
      includeContact: true,
    },
  }
}

export function createReserveAiFrame(
  db: Database,
): ReplyLibraryRepository['reserveAiFrame'] {
  return (input) =>
    db.transaction(async (tx) => {
      const count = input.optionCounts.opening ?? 0
      if (!Number.isSafeInteger(count) || count < 0 || count > 256) return null
      // Serializes simultaneous generation for this Property, including unused options.
      const [property] = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(
          and(
            eq(properties.id, input.propertyId),
            eq(properties.organizationId, input.organizationId),
          ),
        )
        .for('no key update')
      if (!property) return null
      const [existing] = await tx
        .select()
        .from(replyAiFrameReservations)
        .where(
          and(
            ...reservationScope(input),
            eq(replyAiFrameReservations.generationSeed, input.generationSeed),
          ),
        )
      if (
        input.keepSignOff !== undefined &&
        (!Number.isSafeInteger(input.keepSignOff) ||
          input.keepSignOff < 0 ||
          input.keepSignOff >= Math.max(1, input.optionCounts.signOff) ||
          (existing && existing.choices?.signOff !== input.keepSignOff))
      )
        return null
      if (existing)
        return { choices: existing.choices, closingOrder: existing.closingOrder }
      const generated = await generationUsage(tx, input)
      const selected = chooseFrame(input, generated)
      // A monotonic reservation time also rotates calls arriving in the same millisecond.
      const lastUse = generated.reduce(
        (latest, row) => Math.max(latest, row.usedAt),
        -Infinity,
      )
      await tx.insert(replyAiFrameReservations).values({
        ...selected,
        organizationId: input.organizationId,
        propertyId: input.propertyId,
        languageGroup: input.languageGroup,
        ratingBand: input.ratingBand,
        voiceDigest: input.voiceDigest,
        generationSeed: input.generationSeed,
        createdAt: new Date(Math.max(input.nowEpochMillis, lastUse + 1)),
      })
      return selected
    })
}
