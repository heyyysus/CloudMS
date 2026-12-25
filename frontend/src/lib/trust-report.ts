import type {
  TrustLedgerEntryType,
  TrustReportGranularity,
  TrustReportRange,
} from '@/api/trustReport'
import type { InvoiceItemType } from '@/api/invoices'
import { INVOICE_ITEM_TYPE_OPTIONS } from './invoice-options'

export const TRUST_REPORT_RANGES: { value: TrustReportRange; label: string }[] = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-3-months', label: 'Last 3 months' },
  { value: 'ytd', label: 'Year to date' },
  { value: 'all-time', label: 'All time' },
]

// The range comes from the URL, so anything unknown falls back to the default.
export function parseTrustReportRange(value: string | null): TrustReportRange {
  return TRUST_REPORT_RANGES.find((range) => range.value === value)?.value ?? 'this-month'
}

export const TRUST_ENTRY_TYPE_OPTIONS: { value: TrustLedgerEntryType; label: string }[] = [
  { value: 'payment_received', label: 'Payment received' },
  { value: 'carrier_sweep', label: 'Carrier sweep' },
  { value: 'agency_fee', label: 'Agency fee' },
]

export const TRUST_ENTRY_TYPE_LABEL = Object.fromEntries(
  TRUST_ENTRY_TYPE_OPTIONS.map((option) => [option.value, option.label])
) as Record<TrustLedgerEntryType, string>

export interface TrustEntriesView {
  entryType?: TrustLedgerEntryType
  itemType?: InvoiceItemType
  carrierId?: string
  // 1-based.
  page: number
}

// Like the range, these come from the URL, so an unknown value is dropped. A
// carrier id can only be checked by the server.
export function parseTrustEntriesView(params: URLSearchParams): TrustEntriesView {
  const page = Number(params.get('page'))
  return {
    entryType: TRUST_ENTRY_TYPE_OPTIONS.find((o) => o.value === params.get('entryType'))?.value,
    itemType: INVOICE_ITEM_TYPE_OPTIONS.find((o) => o.value === params.get('itemType'))?.value,
    carrierId: params.get('carrierId') || undefined,
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  }
}

// A bucket is a plain calendar date. Parsing and formatting it both in UTC
// keeps it on that date in every browser time zone.
function formatUtc(isoDate: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    ...options,
    timeZone: 'UTC',
  })
}

export function formatBucketTick(bucketStart: string, granularity: TrustReportGranularity): string {
  return granularity === 'month'
    ? formatUtc(bucketStart, { month: 'short', year: '2-digit' })
    : formatUtc(bucketStart, { month: 'short', day: 'numeric' })
}

export function formatBucketLabel(
  bucketStart: string,
  granularity: TrustReportGranularity
): string {
  if (granularity === 'month') return formatUtc(bucketStart, { month: 'long', year: 'numeric' })
  const date = formatUtc(bucketStart, { month: 'short', day: 'numeric', year: 'numeric' })
  return granularity === 'week' ? `Week of ${date}` : date
}
