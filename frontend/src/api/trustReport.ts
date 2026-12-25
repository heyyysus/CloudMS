import { request } from './client'
import type { InvoiceItemType } from './invoices'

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

export type TrustLedgerEntryType = 'payment_received' | 'carrier_sweep' | 'agency_fee'

export interface TrustReportEntry {
  id: string
  // The organization's calendar date for the entry. Show this rather than
  // `createdAt`, which a browser would render in its own time zone.
  entryDate: string
  createdAt: string
  entryType: TrustLedgerEntryType
  direction: 'in' | 'out'
  amount: string
  note: string | null
  clientId: string
  clientName: string
  policyId: string
  policyNumber: string
  // Set on carrier sweeps only.
  carrierId: string | null
  carrierName: string | null
  // Null on payments received, which cover a whole invoice.
  itemType: InvoiceItemType | null
}

export interface TrustReportEntriesPage {
  rows: TrustReportEntry[]
  total: number
  limit: number
  offset: number
}

export interface TrustReportEntriesParams {
  range: TrustReportRange
  entryType?: TrustLedgerEntryType
  itemType?: InvoiceItemType
  carrierId?: string
  limit: number
  offset: number
}

export function getTrustReportEntries(
  params: TrustReportEntriesParams,
  signal?: AbortSignal
): Promise<TrustReportEntriesPage> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value))
  }
  return request(`/trust-report/entries?${query}`, { signal })
}
