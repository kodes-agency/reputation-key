import { backfillReplyInputs } from '../../src/contexts/reputation/public-api'
import { withSystemScope } from '../../src/shared/db/system-scope.server'
import { getDb } from '../../src/shared/db'
import {
  replyInputBackfillCommandSpec,
  runReplyInputBackfill,
} from '../../src/shared/ops/reply-input-backfill-command'
import { runDatabaseOperatorCommand } from './operator-command'

const argv = process.argv.slice(2)

runDatabaseOperatorCommand(
  replyInputBackfillCommandSpec,
  (ctx, args, io) =>
    runReplyInputBackfill(
      ctx,
      args,
      io,
      (options) =>
        withSystemScope('reply-input-backfill', () =>
          backfillReplyInputs(getDb(), options),
        ),
      argv,
    ),
  argv,
)
  .then((result) => {
    process.exitCode = result.exitCode
  })
  .catch(() => {
    console.error('Reply input maintenance failed to start')
    process.exitCode = 1
  })
