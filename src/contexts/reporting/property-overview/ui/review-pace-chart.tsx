import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import {
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '#/components/ui/chart'
import { ChartFrame } from '#/components/ui/chart-frame'
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableCaption,
} from '#/components/ui/table'
import { formatLocalDate, formatNumber } from '#/shared/format/format'
import type { reviewPace } from './review-pace'

const config = {
  current: { label: 'Running total', color: 'var(--chart-1)' },
  previous: { label: 'Previous 30 days', color: 'var(--chart-compared)' },
} satisfies ChartConfig

const short = (day: string) => formatLocalDate(day, { year: false }) ?? day

export default function ReviewPaceChart({
  rows,
}: {
  rows: NonNullable<ReturnType<typeof reviewPace>>
}) {
  const last = rows.at(-1)
  if (!last) return null
  return (
    <div className="space-y-2">
      <ChartFrame
        config={config}
        label="Cumulative review counts"
        caption={`Running total · ${formatNumber(last.current)} reviews against ${formatNumber(last.previous)} in the previous 30 days (dashed)`}
        size="compact"
      >
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={short}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
            minTickGap={30}
          />
          <YAxis width={34} allowDecimals={false} tickLine={false} axisLine={false} />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const point = payload[0]?.payload
                  return point ? `${short(point.date)} vs ${short(point.priorDate)}` : ''
                }}
              />
            }
          />
          <Line
            dataKey="previous"
            type="linear"
            dot={false}
            stroke="var(--color-previous)"
            strokeDasharray="5 4"
            strokeWidth={2}
            isAnimationActive={false}
          />
          <Line
            dataKey="current"
            type="linear"
            dot={false}
            stroke="var(--color-current)"
            strokeWidth={2}
            isAnimationActive={false}
          />
        </LineChart>
      </ChartFrame>
      <details className="text-sm">
        <summary className="cursor-pointer max-md:min-h-(--control-touch) max-md:py-3 font-medium">
          Daily totals
        </summary>
        <Table>
          <TableCaption>
            Running totals by property date. The first and last days can be partial.
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Total</TableHead>
              <TableHead>Prior date</TableHead>
              <TableHead>Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.date}>
                <TableCell>{short(row.date)}</TableCell>
                <TableCell>{formatNumber(row.current)}</TableCell>
                <TableCell>{short(row.priorDate)}</TableCell>
                <TableCell>{formatNumber(row.previous)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  )
}
