import { and, count, desc, eq, isNotNull, isNull, notInArray, type SQL, sql } from "drizzle-orm"
import { db } from "../db"
import {
  autoPolicies,
  carriers,
  clients,
  invoiceItems,
  organizations,
  persons,
  trustLedger,
} from "../db/schema"
import { centsToAmount, toCents } from "../money"
import type {
  InvoiceItemType,
  TrustLedgerDirection,
  TrustLedgerEntry,
  TrustLedgerEntryType,
} from "../types"

const withCarrier = { carrier: { columns: { id: true, name: true } } } as const

export async function listTrustLedgerByPolicyId(orgId: string, policyId: string) {
  return db.query.trustLedger.findMany({
    where: and(eq(trustLedger.policyId, policyId), eq(trustLedger.orgId, orgId)),
    orderBy: [desc(trustLedger.createdAt), desc(trustLedger.id)],
    with: withCarrier,
  })
}

export async function listTrustLedgerByClientId(orgId: string, clientId: string) {
  return db.query.trustLedger.findMany({
    where: and(eq(trustLedger.clientId, clientId), eq(trustLedger.orgId, orgId)),
    orderBy: [desc(trustLedger.createdAt), desc(trustLedger.id)],
    with: withCarrier,
  })
}

// Trust balance = money in - money out, over the scoped entries. Reversals are
// ordinary opposite-direction rows, so they net out here automatically.
function balanceOf(entries: Pick<TrustLedgerEntry, "direction" | "amount">[]): string {
  const cents = entries.reduce(
    (acc, e) => acc + (e.direction === "in" ? toCents(e.amount) : -toCents(e.amount)),
    0
  )
  return centsToAmount(cents)
}

export async function getTrustBalanceByPolicyId(orgId: string, policyId: string): Promise<string> {
  const rows = await db
    .select({ direction: trustLedger.direction, amount: trustLedger.amount })
    .from(trustLedger)
    .where(and(eq(trustLedger.policyId, policyId), eq(trustLedger.orgId, orgId)))
  return balanceOf(rows)
}

export async function getTrustBalanceByClientId(orgId: string, clientId: string): Promise<string> {
  const rows = await db
    .select({ direction: trustLedger.direction, amount: trustLedger.amount })
    .from(trustLedger)
    .where(and(eq(trustLedger.clientId, clientId), eq(trustLedger.orgId, orgId)))
  return balanceOf(rows)
}

export const TRUST_REPORT_RANGES = ["this-month", "last-3-months", "ytd", "all-time"] as const
export type TrustReportRange = (typeof TRUST_REPORT_RANGES)[number]

export type TrustReportGranularity = "day" | "week" | "month"

const RANGE_GRANULARITY: Record<TrustReportRange, TrustReportGranularity> = {
  "this-month": "day",
  "last-3-months": "week",
  ytd: "month",
  "all-time": "month",
}

// A row counts as-corrected only if it isn't itself a reversal (reversalOfId
// is null) and nothing has reversed it - the void path (payments.ts) never
// mutates the original entry, it inserts a mirror-direction row pointing back
// at it, so both sides of a reversed pair must be dropped to see money as it
// stands today.
function asCorrected(orgId: string) {
  const reversedIds = db
    .select({ id: trustLedger.reversalOfId })
    .from(trustLedger)
    .where(and(eq(trustLedger.orgId, orgId), isNotNull(trustLedger.reversalOfId)))
  return and(
    eq(trustLedger.orgId, orgId),
    isNull(trustLedger.reversalOfId),
    notInArray(trustLedger.id, reversedIds)
  )
}

// created_at is stored as a UTC instant; reading it back as the organization's
// wall clock (the inverse of the write-path idiom at jobs/planner.ts:52-53) is
// what lets date_trunc bucket by the org's own calendar days/weeks/months
// instead of UTC's.
function localCreatedAt() {
  return sql`(${trustLedger.createdAt} at time zone 'UTC' at time zone ${organizations.reminderTimezone})`
}

function localNow() {
  return sql`(now() at time zone ${organizations.reminderTimezone})`
}

// The org-local wall-clock instant a range begins, or null for "all-time"
// (no lower bound).
function rangeStart(range: TrustReportRange) {
  switch (range) {
    case "this-month":
      return sql`date_trunc('month', ${localNow()})`
    case "last-3-months":
      return sql`(date_trunc('month', ${localNow()}) - interval '2 months')`
    case "ytd":
      return sql`date_trunc('year', ${localNow()})`
    case "all-time":
      return null
  }
}

function beforeRange(range: TrustReportRange) {
  const start = rangeStart(range)
  return start === null ? sql`false` : sql`${localCreatedAt()} < ${start}`
}

function inRange(range: TrustReportRange) {
  const start = rangeStart(range)
  return start === null ? sql`true` : sql`${localCreatedAt()} >= ${start}`
}

function orgJoin(orgId: string) {
  return and(eq(organizations.id, trustLedger.orgId), eq(organizations.id, orgId))
}

// Calendar dates go out as YYYY-MM-DD text: letting the pg driver parse an
// org-local wall clock into a JS Date would reinterpret it through the
// process's own time zone.
function isoDate(localTimestamp: SQL) {
  return sql<string>`${localTimestamp}::date::text`
}

function bucketOf(range: TrustReportRange, localTimestamp: SQL) {
  return isoDate(sql`date_trunc(${RANGE_GRANULARITY[range]}, ${localTimestamp})`)
}

export interface TrustReportSummary {
  // Org-local calendar dates, both inclusive. rangeStart is null for
  // "all-time", which has no lower bound; rangeEnd is always today.
  rangeStart: string | null
  rangeEnd: string
  granularity: TrustReportGranularity
  openingBalance: string
  totalIn: string
  totalOut: string
  closingBalance: string
}

// opening = as-corrected net strictly before the range; totalIn/totalOut =
// as-corrected in/out within it. Every as-corrected row falls on exactly one
// side of rangeStart, so one query (not two) covers the whole thing.
export async function getTrustReportSummary(
  orgId: string,
  range: TrustReportRange
): Promise<TrustReportSummary> {
  const start = rangeStart(range)
  const [bounds] = await db
    .select({
      rangeStart: start === null ? sql<null>`null` : isoDate(start),
      rangeEnd: isoDate(localNow()),
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))

  const rows = await db
    .select({
      direction: trustLedger.direction,
      amount: trustLedger.amount,
      before: sql<boolean>`${beforeRange(range)}`,
    })
    .from(trustLedger)
    .innerJoin(organizations, orgJoin(orgId))
    .where(asCorrected(orgId))

  let openingCents = 0
  let inCents = 0
  let outCents = 0
  for (const row of rows) {
    const cents = toCents(row.amount)
    if (row.before) {
      openingCents += row.direction === "in" ? cents : -cents
    } else if (row.direction === "in") {
      inCents += cents
    } else {
      outCents += cents
    }
  }
  return {
    ...bounds,
    granularity: RANGE_GRANULARITY[range],
    openingBalance: centsToAmount(openingCents),
    totalIn: centsToAmount(inCents),
    totalOut: centsToAmount(outCents),
    closingBalance: centsToAmount(openingCents + inCents - outCents),
  }
}

export interface TrustReportSeriesPoint {
  bucketStart: string
  // Running balance at the end of the bucket.
  balance: string
  in: string
  out: string
}

// Buckets are plain calendar dates, so stepping them in UTC never meets a
// daylight-saving shift.
function nextBucket(bucketStart: string, granularity: TrustReportGranularity): string {
  const date = new Date(`${bucketStart}T00:00:00Z`)
  if (granularity === "month") date.setUTCMonth(date.getUTCMonth() + 1)
  else date.setUTCDate(date.getUTCDate() + (granularity === "week" ? 7 : 1))
  return date.toISOString().slice(0, 10)
}

// One point per bucket from the start of the range through today, idle buckets
// included, so a chart of it has no gaps. "all-time" starts at the first
// entry's bucket, and is empty when there are no entries. A week bucket starts
// on Monday, so the first one can start before the range does; it still counts
// only entries inside the range.
export async function getTrustReportSeries(
  orgId: string,
  range: TrustReportRange
): Promise<TrustReportSeriesPoint[]> {
  const start = rangeStart(range)
  const [bounds] = await db
    .select({
      first: start === null ? sql<null>`null` : bucketOf(range, start),
      last: bucketOf(range, localNow()),
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
  const rows = await db
    .select({
      bucket: bucketOf(range, localCreatedAt()),
      direction: trustLedger.direction,
      amount: trustLedger.amount,
      before: sql<boolean>`${beforeRange(range)}`,
    })
    .from(trustLedger)
    .innerJoin(organizations, orgJoin(orgId))
    .where(asCorrected(orgId))

  let runningCents = 0
  const buckets = new Map<string, { inCents: number; outCents: number }>()
  for (const row of rows) {
    const cents = toCents(row.amount)
    if (row.before) {
      runningCents += row.direction === "in" ? cents : -cents
      continue
    }
    const bucket = buckets.get(row.bucket) ?? { inCents: 0, outCents: 0 }
    if (row.direction === "in") bucket.inCents += cents
    else bucket.outCents += cents
    buckets.set(row.bucket, bucket)
  }

  // ISO dates sort as text.
  const first = bounds.first ?? [...buckets.keys()].sort()[0]
  if (first === undefined) return []

  const points: TrustReportSeriesPoint[] = []
  for (
    let bucketStart = first;
    bucketStart <= bounds.last;
    bucketStart = nextBucket(bucketStart, RANGE_GRANULARITY[range])
  ) {
    const { inCents, outCents } = buckets.get(bucketStart) ?? { inCents: 0, outCents: 0 }
    runningCents += inCents - outCents
    points.push({
      bucketStart,
      balance: centsToAmount(runningCents),
      in: centsToAmount(inCents),
      out: centsToAmount(outCents),
    })
  }
  return points
}

export interface TrustReportEntriesFilter {
  entryType?: TrustLedgerEntryType
  itemType?: InvoiceItemType
  carrierId?: string
  limit: number
  offset: number
}

export interface TrustReportEntry {
  id: string
  createdAt: Date
  // createdAt as a YYYY-MM-DD date in the org's time zone, the same day the
  // range and the series put this entry on.
  entryDate: string
  entryType: TrustLedgerEntryType
  direction: TrustLedgerDirection
  amount: string
  note: string | null
  clientId: string
  clientName: string
  policyId: string
  policyNumber: string
  carrierId: string | null
  carrierName: string | null
  itemType: InvoiceItemType | null
}

// The page shape for paginated endpoints: { rows, total, limit, offset }.
export interface TrustReportEntriesPage {
  rows: TrustReportEntry[]
  total: number
  limit: number
  offset: number
}

// Newest first, as-corrected, scoped to the range. Joins in the display
// fields a reviewer needs (client name, policy number, carrier, item type)
// rather than making the frontend re-fetch each one.
export async function getTrustReportEntries(
  orgId: string,
  range: TrustReportRange,
  filter: TrustReportEntriesFilter
): Promise<TrustReportEntriesPage> {
  const conditions = [asCorrected(orgId), inRange(range)]
  if (filter.entryType) conditions.push(eq(trustLedger.entryType, filter.entryType))
  if (filter.itemType) conditions.push(eq(invoiceItems.type, filter.itemType))
  if (filter.carrierId) conditions.push(eq(trustLedger.carrierId, filter.carrierId))

  const rows = await db
    .select({
      id: trustLedger.id,
      createdAt: trustLedger.createdAt,
      entryDate: isoDate(localCreatedAt()),
      entryType: trustLedger.entryType,
      direction: trustLedger.direction,
      amount: trustLedger.amount,
      note: trustLedger.note,
      clientId: trustLedger.clientId,
      clientName: sql<string>`${persons.firstName} || ' ' || ${persons.lastName}`,
      policyId: trustLedger.policyId,
      policyNumber: autoPolicies.policyNumber,
      carrierId: trustLedger.carrierId,
      carrierName: carriers.name,
      itemType: invoiceItems.type,
    })
    .from(trustLedger)
    .innerJoin(organizations, orgJoin(orgId))
    .innerJoin(clients, and(eq(clients.id, trustLedger.clientId), eq(clients.orgId, orgId)))
    .innerJoin(persons, and(eq(persons.id, clients.namedInsuredId), eq(persons.orgId, orgId)))
    .innerJoin(
      autoPolicies,
      and(eq(autoPolicies.id, trustLedger.policyId), eq(autoPolicies.orgId, orgId))
    )
    .leftJoin(carriers, and(eq(carriers.id, trustLedger.carrierId), eq(carriers.orgId, orgId)))
    .leftJoin(
      invoiceItems,
      and(eq(invoiceItems.id, trustLedger.invoiceItemId), eq(invoiceItems.orgId, orgId))
    )
    .where(and(...conditions))
    .orderBy(desc(trustLedger.createdAt), desc(trustLedger.id))
    .limit(filter.limit)
    .offset(filter.offset)

  // Counted separately rather than with count(*) over (), which has no row to
  // report the total on when the offset is past the last page.
  const [{ total }] = await db
    .select({ total: count() })
    .from(trustLedger)
    .innerJoin(organizations, orgJoin(orgId))
    .leftJoin(
      invoiceItems,
      and(eq(invoiceItems.id, trustLedger.invoiceItemId), eq(invoiceItems.orgId, orgId))
    )
    .where(and(...conditions))

  return { rows, total, limit: filter.limit, offset: filter.offset }
}
