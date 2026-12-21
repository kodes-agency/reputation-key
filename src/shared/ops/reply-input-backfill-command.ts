import { z } from 'zod/v4'
import type {
  OperatorArgs,
  OperatorCommandSpec,
  OperatorContext,
  OperatorIO,
} from './operator-command'

export const replyInputBackfillCommandSpec: OperatorCommandSpec = Object.freeze({
  name: 'ops:reply-input-backfill',
  scope: 'property',
  mutation: true,
  destructive: true,
  requiresTicket: true,
  batchSize: { default: 100, max: 100 },
  usage:
    'pnpm ops reply-input-backfill --operator <id> --org <id> --property <uuid> [--batch-size <1-100>] [--apply --ticket <ref> --reason <text> --yes ops:reply-input-backfill]',
})

const scopeSchema = z.strictObject({
  organizationId: z.string().regex(/^[A-Za-z0-9_.:-]{1,255}$/u),
  propertyId: z.uuid(),
})

type Backfill = (
  options: Readonly<z.infer<typeof scopeSchema> & { limit: number; apply: boolean }>,
) => Promise<
  Readonly<{
    journalHead: string
    ready: boolean
    scanned: number
    changed: number
    skipped: number
    failed: number
    remaining: boolean
  }>
>

export async function runReplyInputBackfill(
  ctx: OperatorContext,
  args: OperatorArgs,
  io: OperatorIO,
  backfill: Backfill,
  argv: readonly string[],
): Promise<number> {
  const scope = scopeSchema.safeParse({
    organizationId: ctx.organizationId,
    propertyId: ctx.propertyId,
  })
  if (
    !scope.success ||
    args.positionals.length ||
    args.organizations.length !== 1 ||
    argv.filter((token) => token === '--property').length !== 1 ||
    !ctx.batchSize ||
    (!ctx.dryRun && (!ctx.reason?.trim() || !ctx.ticket?.trim()))
  ) {
    io.err(replyInputBackfillCommandSpec.usage)
    return 1
  }
  try {
    const { journalHead, ready, scanned, changed, skipped, failed, remaining } =
      await backfill({ ...scope.data, apply: !ctx.dryRun, limit: ctx.batchSize })
    io.out(
      JSON.stringify({
        journalHead,
        ready,
        scanned,
        changed,
        skipped,
        failed,
        remaining,
      }),
    )
    return failed || !ready ? 1 : 0
  } catch {
    io.err(
      'Reply input maintenance stopped. Verify the Property scope, journal, source trigger, pending index and primary connection.',
    )
    return 1
  }
}
