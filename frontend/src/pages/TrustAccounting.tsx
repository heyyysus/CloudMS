import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { getCarriers } from '@/api/carriers'
import {
  getTrustReportEntries,
  getTrustReportSeries,
  getTrustReportSummary,
  type TrustReportSummary,
} from '@/api/trustReport'
import { TrustReportChart } from '@/components/admin/trust-report-chart'
import { TrustLedgerTable } from '@/components/admin/trust-ledger-table'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/date-display'
import { formatMoney } from '@/lib/money'
import { parseTrustEntriesView, parseTrustReportRange, TRUST_REPORT_RANGES } from '@/lib/trust-report'

interface TrustAccountingProps {
  getSummaryFn?: typeof getTrustReportSummary
  getSeriesFn?: typeof getTrustReportSeries
  getEntriesFn?: typeof getTrustReportEntries
  getCarriersFn?: typeof getCarriers
}

function TrustAccounting({
  getSummaryFn = getTrustReportSummary,
  getSeriesFn = getTrustReportSeries,
  getEntriesFn = getTrustReportEntries,
  getCarriersFn = getCarriers,
}: TrustAccountingProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const range = parseTrustReportRange(searchParams.get('range'))

  // staleTime 0 overrides the app-wide five minutes: a payment recorded a
  // moment ago must be in the numbers someone ties to a bank statement.
  const summary = useQuery({
    queryKey: ['trustReport', 'summary', range],
    queryFn: ({ signal }) => getSummaryFn(range, signal),
    staleTime: 0,
  })
  const series = useQuery({
    queryKey: ['trustReport', 'series', range],
    queryFn: ({ signal }) => getSeriesFn(range, signal),
    staleTime: 0,
  })

  // Every control on the page writes here. A change to anything but the page
  // starts again at page 1, because the old page number means nothing in a
  // different list.
  function updateParams(changes: Record<string, string | undefined>) {
    setSearchParams(
      (params) => {
        params.delete('page')
        for (const [key, value] of Object.entries(changes)) {
          if (value === undefined) params.delete(key)
          else params.set(key, value)
        }
        return params
      },
      { replace: true }
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Trust Accounting</h1>
        <p className="text-muted-foreground">Money held in trust on behalf of clients.</p>
      </div>

      <div role="group" aria-label="Date range" className="flex flex-wrap gap-2">
        {TRUST_REPORT_RANGES.map(({ value, label }) => (
          <Button
            key={value}
            size="sm"
            variant={value === range ? 'default' : 'outline'}
            aria-pressed={value === range}
            onClick={() => updateParams({ range: value })}
          >
            {label}
          </Button>
        ))}
      </div>

      {summary.isError || series.isError ? (
        <p className="text-sm text-destructive">Failed to load the trust report.</p>
      ) : summary.isPending || series.isPending ? (
        <>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-120 w-full" />
        </>
      ) : (
        <>
          <SummaryTiles summary={summary.data} />
          <Card>
            <CardContent>
              {series.data.length === 0 ? (
                <p className="text-sm text-muted-foreground">No trust activity yet.</p>
              ) : (
                <TrustReportChart points={series.data} granularity={summary.data.granularity} />
              )}
            </CardContent>
          </Card>
        </>
      )}

      <TrustLedgerTable
        range={range}
        view={parseTrustEntriesView(searchParams)}
        onChange={updateParams}
        getEntriesFn={getEntriesFn}
        getCarriersFn={getCarriersFn}
      />
    </div>
  )
}

function SummaryTiles({ summary }: { summary: TrustReportSummary }) {
  const tiles = [
    { label: 'Opening balance', amount: summary.openingBalance },
    { label: 'Total in', amount: summary.totalIn },
    { label: 'Total out', amount: summary.totalOut },
    { label: 'Closing balance', amount: summary.closingBalance },
  ]
  const end = formatDate(summary.rangeEnd)

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        {summary.rangeStart ? `${formatDate(summary.rangeStart)} – ${end}` : `Through ${end}`}
      </p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(({ label, amount }) => (
          <Card key={label} size="sm">
            <CardContent className="flex flex-col gap-1">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold break-words">{formatMoney(amount)}</dd>
            </CardContent>
          </Card>
        ))}
      </dl>
    </div>
  )
}

export default TrustAccounting
