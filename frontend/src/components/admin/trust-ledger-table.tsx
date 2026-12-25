import { useId } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { getCarriers } from '@/api/carriers'
import type { getTrustReportEntries, TrustReportRange } from '@/api/trustReport'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { PaginationControls } from '@/components/ui/pagination-controls'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatDate } from '@/lib/date-display'
import { INVOICE_ITEM_TYPE_LABEL, INVOICE_ITEM_TYPE_OPTIONS } from '@/lib/invoice-options'
import { formatMoney } from '@/lib/money'
import {
  TRUST_ENTRY_TYPE_LABEL,
  TRUST_ENTRY_TYPE_OPTIONS,
  type TrustEntriesView,
} from '@/lib/trust-report'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 25

interface TrustLedgerTableProps {
  range: TrustReportRange
  view: TrustEntriesView
  // Search params to change; undefined removes one.
  onChange: (changes: Record<string, string | undefined>) => void
  getEntriesFn: typeof getTrustReportEntries
  getCarriersFn: typeof getCarriers
}

export function TrustLedgerTable({
  range,
  view,
  onChange,
  getEntriesFn,
  getCarriersFn,
}: TrustLedgerTableProps) {
  const { page, ...filters } = view
  const hasFilters = Object.values(filters).some(Boolean)
  const params = { range, ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }

  const entries = useQuery({
    queryKey: ['trustReport', 'entries', params],
    queryFn: ({ signal }) => getEntriesFn(params, signal),
    staleTime: 0,
    // The old rows stay, dimmed, while the next page loads, so the page does
    // not jump.
    placeholderData: keepPreviousData,
  })
  const carriers = useQuery({
    queryKey: ['carriers'],
    queryFn: ({ signal }) => getCarriersFn(signal),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Ledger entries</h2>
        </CardTitle>
        {hasFilters && (
          <CardAction>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                onChange({ entryType: undefined, itemType: undefined, carrierId: undefined })
              }
            >
              Clear filters
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <FilterSelect
            label="Entry type"
            allLabel="All entry types"
            value={filters.entryType}
            options={TRUST_ENTRY_TYPE_OPTIONS}
            onChange={(entryType) => onChange({ entryType })}
          />
          <FilterSelect
            label="Item type"
            allLabel="All item types"
            value={filters.itemType}
            options={INVOICE_ITEM_TYPE_OPTIONS}
            onChange={(itemType) => onChange({ itemType })}
            hint="Payments received are hidden, because they have no item type."
          />
          <FilterSelect
            label="Carrier"
            allLabel="All carriers"
            value={filters.carrierId}
            options={(carriers.data ?? []).map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(carrierId) => onChange({ carrierId })}
            hint="Only carrier sweeps are shown, because no other entry has a carrier."
          />
        </div>
        {carriers.isError && (
          <p className="text-sm text-destructive">Failed to load the carrier list.</p>
        )}

        {entries.isError ? (
          <p className="text-sm text-destructive">Failed to load ledger entries.</p>
        ) : entries.isPending ? (
          <Skeleton className="h-96 w-full" />
        ) : entries.data.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            {hasFilters ? 'No entries match these filters.' : 'No entries in this date range.'}
          </p>
        ) : (
          <>
            {entries.data.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No entries on this page.</p>
            ) : (
              <Table
                aria-label="Ledger entries"
                aria-busy={entries.isPlaceholderData}
                className={cn(entries.isPlaceholderData && 'opacity-50')}
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Client</TableHead>
                    <TableHead>Policy number</TableHead>
                    <TableHead>Entry type</TableHead>
                    <TableHead>Item type</TableHead>
                    <TableHead>Carrier</TableHead>
                    <TableHead>Direction</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.data.rows.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="tabular-nums">{formatDate(entry.entryDate)}</TableCell>
                      <TableCell>
                        <Link
                          to={`/clients/${entry.clientId}`}
                          className="underline-offset-4 hover:underline"
                        >
                          {entry.clientName}
                        </Link>
                      </TableCell>
                      <TableCell>{entry.policyNumber}</TableCell>
                      <TableCell>{TRUST_ENTRY_TYPE_LABEL[entry.entryType]}</TableCell>
                      <TableCell>
                        {entry.itemType ? INVOICE_ITEM_TYPE_LABEL[entry.itemType] : '—'}
                      </TableCell>
                      <TableCell>{entry.carrierName ?? '—'}</TableCell>
                      <TableCell>{entry.direction === 'in' ? 'In' : 'Out'}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(entry.amount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <PaginationControls
              page={page}
              pageSize={PAGE_SIZE}
              total={entries.data.total}
              onPageChange={(next) => onChange({ page: next === 1 ? undefined : String(next) })}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

// Radix Select does not allow an empty item value, so "no filter" needs one.
const ALL = 'all'

interface FilterSelectProps<T extends string> {
  label: string
  allLabel: string
  value: T | undefined
  options: { value: T; label: string }[]
  onChange: (value: T | undefined) => void
  // Shown while a value is selected.
  hint?: string
}

function FilterSelect<T extends string>({
  label,
  allLabel,
  value,
  options,
  onChange,
  hint,
}: FilterSelectProps<T>) {
  const id = useId()
  const showHint = Boolean(hint && value)

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value ?? ALL}
        onValueChange={(next) => onChange(next === ALL ? undefined : (next as T))}
      >
        <SelectTrigger id={id} aria-describedby={showHint ? `${id}-hint` : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {showHint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}
