import { request } from './client'

export type TrustReportRange = 'this-month' | 'last-3-months' | 'ytd' | 'all-time'

export type TrustReportGranularity = 'day' | 'week' | 'month'

// Dates are 'YYYY-MM-DD' in the organization's time zone, and amounts are
// decimal strings. `rangeStart` is null for 'all-time'.
export interface TrustReportSummary {
  rangeStart: string | null
  rangeEnd: string
  granularity: TrustReportGranularity
  openingBalance: string
  totalIn: string
  totalOut: string
  closingBalance: string
}

export interface TrustReportSeriesPoint {
  bucketStart: string
  // Running balance at the end of the bucket.
  balance: string
  in: string
  out: string
}

export function getTrustReportSummary(
  range: TrustReportRange,
  signal?: AbortSignal
): Promise<TrustReportSummary> {
  return request(`/trust-report/summary?range=${range}`, { signal })
}

export function getTrustReportSeries(
  range: TrustReportRange,
  signal?: AbortSignal
): Promise<TrustReportSeriesPoint[]> {
  return request(`/trust-report/series?range=${range}`, { signal })
}
