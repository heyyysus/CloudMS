import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'
import type { TrustReportGranularity, TrustReportSeriesPoint } from '@/api/trustReport'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { formatMoney } from '@/lib/money'
import { formatBucketLabel, formatBucketTick } from '@/lib/trust-report'

const chartConfig = {
  balance: { label: 'Balance', color: 'var(--foreground)' },
  in: { label: 'Money in', color: 'var(--chart-1)' },
  out: { label: 'Money out', color: 'var(--chart-2)' },
} satisfies ChartConfig

const axisMoney = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
})

// Shared by both panels. The same width on both y axes is what keeps a date at
// the same x position in each.
const Y_AXIS_WIDTH = 56
const TICK = { fill: 'var(--muted-foreground)' }
const SYNC_ID = 'trust-report'
const MARGIN = { top: 8, right: 8, bottom: 0, left: 0 }

interface TrustReportChartProps {
  points: TrustReportSeriesPoint[]
  granularity: TrustReportGranularity
}

// Two panels rather than one chart: a balance is often many times larger than
// a single day's movement, which would flatten the bars on a shared axis.
export function TrustReportChart({ points, granularity }: TrustReportChartProps) {
  const data = points.map((point) => ({
    bucketStart: point.bucketStart,
    balance: Number(point.balance),
    in: Number(point.in),
    out: Number(point.out),
  }))

  const xAxis = (
    <XAxis
      dataKey="bucketStart"
      // The default scale depends on whether the chart has bars, which would
      // put the same date at a different x in each panel.
      scale="band"
      tickFormatter={(value: string) => formatBucketTick(value, granularity)}
      tick={TICK}
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      minTickGap={24}
    />
  )
  const yAxis = (
    <YAxis
      width={Y_AXIS_WIDTH}
      tickFormatter={(value: number) => axisMoney.format(value)}
      tick={TICK}
      tickLine={false}
      axisLine={false}
    />
  )
  const tooltip = (
    <ChartTooltip
      isAnimationActive={false}
      content={
        <ChartTooltipContent
          formatLabel={(label) => formatBucketLabel(label, granularity)}
          formatValue={formatMoney}
        />
      }
    />
  )

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="trust-balance-heading" className="flex flex-col gap-2">
        <h2 id="trust-balance-heading" className="text-sm font-medium">
          Running balance
        </h2>
        <ChartContainer config={chartConfig}>
          <ComposedChart data={data} syncId={SYNC_ID} margin={MARGIN}>
            <CartesianGrid vertical={false} />
            {xAxis}
            {yAxis}
            <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
            {tooltip}
            <Line
              dataKey="balance"
              type="linear"
              stroke="var(--color-balance)"
              strokeWidth={2}
              // A line through one point draws nothing, so mark the point.
              dot={data.length === 1 ? { r: 4, fill: 'var(--color-balance)' } : false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
      </section>

      <section aria-labelledby="trust-movement-heading" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 id="trust-movement-heading" className="text-sm font-medium">
            Money in and out
          </h2>
          <ul className="flex gap-4 text-xs text-muted-foreground">
            {(['in', 'out'] as const).map((key) => (
              <li key={key} className="flex items-center gap-1.5">
                <span
                  className="size-2.5 rounded-xs"
                  style={{ backgroundColor: chartConfig[key].color }}
                />
                {chartConfig[key].label}
              </li>
            ))}
          </ul>
        </div>
        <ChartContainer config={chartConfig} className="h-44">
          <ComposedChart data={data} syncId={SYNC_ID} margin={MARGIN} barGap={2}>
            <CartesianGrid vertical={false} />
            {xAxis}
            {yAxis}
            {tooltip}
            <Bar
              dataKey="in"
              fill="var(--color-in)"
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            />
            <Bar
              dataKey="out"
              fill="var(--color-out)"
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ChartContainer>
      </section>

      {/* The same numbers for a screen reader, which cannot read the SVG. */}
      <div className="sr-only">
        <table>
          <caption>Trust balance and movement by {granularity}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">Money in</th>
              <th scope="col">Money out</th>
              <th scope="col">Balance</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.bucketStart}>
                <th scope="row">{formatBucketLabel(point.bucketStart, granularity)}</th>
                <td>{formatMoney(point.in)}</td>
                <td>{formatMoney(point.out)}</td>
                <td>{formatMoney(point.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
