import type { TrustReportGranularity, TrustReportRange } from '@/api/trustReport'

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
