// TEMPORARY: owner-only check of how far back Google serves performance data.
// Deleted with the Performance redesign (W1). The answer lives in component
// state only: no query cache, no storage, and it carries no metric values.
import { useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import type { probeGooglePerformanceHistory } from '#/contexts/integration/server/google-performance'
import type {
  GooglePerformanceHistoryProbeResult,
  GooglePerformanceHistoryWindowOutcome,
} from '../contracts'

type ProbeState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'running' }>
  | Readonly<{ kind: 'failed' }>
  | Readonly<{ kind: 'done'; result: GooglePerformanceHistoryProbeResult }>

function windowLine(label: string, outcome: GooglePerformanceHistoryWindowOutcome) {
  return outcome.accepted
    ? `${label}: Google answered with ${outcome.datesReturned} days.`
    : `${label}: Google did not answer (${outcome.errorCode ?? 'unknown'}).`
}

function ResultView({
  result,
}: Readonly<{ result: GooglePerformanceHistoryProbeResult }>) {
  if (result.status === 'refused') {
    return (
      <Alert variant="destructive">
        <AlertTitle>Only an Account Admin can run this check.</AlertTitle>
      </Alert>
    )
  }
  if (result.status === 'unavailable') {
    return (
      <Alert variant="destructive">
        <AlertTitle>The check could not run.</AlertTitle>
        <AlertDescription>Reason: {result.reason}</AlertDescription>
      </Alert>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {result.oldestMonthWithAnyNonZero
          ? `Oldest month with any activity: ${result.oldestMonthWithAnyNonZero}.`
          : 'No month had any activity.'}
      </p>
      <p className="text-sm text-muted-foreground">
        {windowLine('Latest 360 days', result.windowA)}{' '}
        {windowLine('Before that', result.windowB)}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">Days returned</TableHead>
            <TableHead className="text-right">Days asked for</TableHead>
            <TableHead>Any activity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.months.map((month) => (
            <TableRow key={month.month}>
              <TableCell>{month.month}</TableCell>
              <TableCell className="text-right tabular-nums">
                {month.datesReturned}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {month.daysInWindow}
              </TableCell>
              <TableCell>{month.anyNonZero ? 'Yes' : 'No'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function GoogleHistoryProbePanel({
  propertyId,
  probe,
}: Readonly<{ propertyId: string; probe: typeof probeGooglePerformanceHistory }>) {
  const run = useServerFn(probe)
  const [state, setState] = useState<ProbeState>({ kind: 'idle' })

  const onRun = async () => {
    setState({ kind: 'running' })
    try {
      const result = await run({ data: { propertyId } })
      setState({ kind: 'done', result })
    } catch {
      setState({ kind: 'failed' })
    }
  }

  return (
    <section
      aria-labelledby="google-history-probe-heading"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="google-history-probe-heading" className="text-base font-semibold">
        Google history check (temporary)
      </h2>
      <p className="text-sm text-muted-foreground">
        Asks Google for the last two years, in two requests, and shows which months it
        answers. It stores nothing and shows no figures.
      </p>
      <div>
        <Button
          type="button"
          onClick={() => void onRun()}
          pending={state.kind === 'running'}
          pendingLabel="Checking"
        >
          Run
        </Button>
      </div>
      {state.kind === 'failed' ? (
        <Alert variant="destructive">
          <AlertTitle>The check did not finish. Try again.</AlertTitle>
        </Alert>
      ) : null}
      {state.kind === 'done' ? <ResultView result={state.result} /> : null}
    </section>
  )
}
