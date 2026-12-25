import request from "supertest"
import { afterEach, describe, expect, it } from "vitest"
import app from "../app"
import { db } from "../db"
import { trustLedger } from "../db/schema"
import { getTrustBalanceByClientId } from "../repositories"
import type { TrustLedgerDirection, TrustLedgerEntryType } from "../types"
import { runInOrg, TestContext } from "./testHelpers"

const ctx = new TestContext()
afterEach(() => ctx.cleanup())

interface EntryInput {
  orgId: string
  clientId: string
  policyId: string
  entryType?: TrustLedgerEntryType
  direction: TrustLedgerDirection
  amount: string
  createdAt: Date
  carrierId?: string
  reversalOfId?: string
}

// Inserted directly (there's no ledger-writing API for an arbitrary
// createdAt) inside runInOrg so the app-role RLS policy sees the right org.
async function insertEntry(input: EntryInput) {
  const [row] = await runInOrg(input.orgId, () =>
    db
      .insert(trustLedger)
      .values({
        orgId: input.orgId,
        clientId: input.clientId,
        policyId: input.policyId,
        entryType: input.entryType ?? "payment_received",
        direction: input.direction,
        amount: input.amount,
        createdAt: input.createdAt,
        carrierId: input.carrierId,
        reversalOfId: input.reversalOfId,
      })
      .returning()
  )
  return row
}

async function setupOrg(reminderTimezone = "America/Chicago") {
  const org = await ctx.org({ reminderTimezone })
  const admin = await ctx.user("tr-admin", "admin", org.id)
  const cookie = await ctx.cookie(admin.id, org.id)
  const client = await ctx.client({ orgId: org.id })
  const policy = await ctx.policy({ orgId: org.id, clientId: client.id })
  return { org, admin, cookie, client, policy }
}

describe("GET /trust-report/*", () => {
  it("buckets a late-night local entry into its own local month, not UTC's", async () => {
    const { org, cookie, client, policy } = await setupOrg()

    // 19:00 CST on Jan 31 is 01:00 UTC on Feb 1 - a UTC-only date_trunc would
    // put this in February.
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "in",
      amount: "100.00",
      createdAt: new Date("2026-02-01T01:00:00.000Z"),
    })

    const res = await request(app).get("/trust-report/series?range=all-time").set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body[0]).toEqual({
      bucketStart: "2026-01-01",
      balance: "100.00",
      in: "100.00",
      out: "0.00",
    })
    // February is still a point on the chart, just an idle one.
    expect(res.body[1]).toEqual({
      bucketStart: "2026-02-01",
      balance: "100.00",
      in: "0.00",
      out: "0.00",
    })

    // The entry carries the same local day, so a list of entries agrees with
    // the bucket it was counted in.
    const entries = await request(app)
      .get("/trust-report/entries?range=all-time")
      .set("Cookie", cookie)
    expect(entries.body.rows[0].entryDate).toBe("2026-01-31")
  })

  it("excludes a voided payment and the reversal that cancels it, from all three endpoints", async () => {
    const { org, cookie, client, policy } = await setupOrg()

    const original = await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "in",
      amount: "50.00",
      createdAt: new Date("2026-03-01T12:00:00.000Z"),
    })
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "out",
      amount: "50.00",
      createdAt: new Date("2026-03-01T13:00:00.000Z"),
      reversalOfId: original.id,
    })

    const summary = await request(app)
      .get("/trust-report/summary?range=all-time")
      .set("Cookie", cookie)
    expect(summary.body).toMatchObject({
      openingBalance: "0.00",
      totalIn: "0.00",
      totalOut: "0.00",
      closingBalance: "0.00",
    })

    const entries = await request(app)
      .get("/trust-report/entries?range=all-time")
      .set("Cookie", cookie)
    expect(entries.body.rows).toEqual([])
    expect(entries.body.total).toBe(0)

    const series = await request(app)
      .get("/trust-report/series?range=all-time")
      .set("Cookie", cookie)
    expect(series.status).toBe(200)
    expect(series.body).toEqual([])
  })

  it("all-time closingBalance matches the client's raw trust balance when reversals cancel out", async () => {
    const { org, cookie, client, policy } = await setupOrg()

    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "in",
      amount: "75.00",
      createdAt: new Date("2026-04-10T15:00:00.000Z"),
    })
    const voided = await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "in",
      amount: "20.00",
      createdAt: new Date("2026-04-11T15:00:00.000Z"),
    })
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "out",
      amount: "20.00",
      createdAt: new Date("2026-04-11T16:00:00.000Z"),
      reversalOfId: voided.id,
    })

    const summary = await request(app)
      .get("/trust-report/summary?range=all-time")
      .set("Cookie", cookie)
    const rawBalance = await runInOrg(org.id, () => getTrustBalanceByClientId(org.id, client.id))
    expect(summary.body.closingBalance).toBe(rawBalance)
    expect(summary.body.closingBalance).toBe("75.00")
  })

  it("rejects a non-admin caller", async () => {
    const { org } = await setupOrg()
    const staff = await ctx.user("tr-staff", "staff", org.id)
    const cookie = await ctx.cookie(staff.id, org.id)

    const res = await request(app).get("/trust-report/summary?range=all-time").set("Cookie", cookie)
    expect(res.status).toBe(403)
  })

  it("400s a limit above the pagination cap", async () => {
    const { cookie } = await setupOrg()

    const res = await request(app)
      .get("/trust-report/entries?range=all-time&limit=500")
      .set("Cookie", cookie)
    expect(res.status).toBe(400)
  })

  it("paginates entries and filters by entryType", async () => {
    const { org, cookie, client, policy } = await setupOrg()

    for (let i = 0; i < 3; i++) {
      await insertEntry({
        orgId: org.id,
        clientId: client.id,
        policyId: policy.id,
        entryType: "payment_received",
        direction: "in",
        amount: "10.00",
        createdAt: new Date(`2026-05-0${i + 1}T12:00:00.000Z`),
      })
    }
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      entryType: "agency_fee",
      direction: "out",
      amount: "5.00",
      createdAt: new Date("2026-05-04T12:00:00.000Z"),
    })

    const page1 = await request(app)
      .get("/trust-report/entries?range=all-time&limit=2&offset=0")
      .set("Cookie", cookie)
    expect(page1.body.total).toBe(4)
    expect(page1.body.rows).toHaveLength(2)
    // Newest first.
    expect(page1.body.rows[0].amount).toBe("5.00")

    const page2 = await request(app)
      .get("/trust-report/entries?range=all-time&limit=2&offset=2")
      .set("Cookie", cookie)
    expect(page2.body.rows).toHaveLength(2)
    expect(page1.body.rows.map((e: { id: string }) => e.id)).not.toEqual(
      expect.arrayContaining(page2.body.rows.map((e: { id: string }) => e.id))
    )

    const filtered = await request(app)
      .get("/trust-report/entries?range=all-time&entryType=agency_fee")
      .set("Cookie", cookie)
    expect(filtered.body.total).toBe(1)
    expect(filtered.body.rows[0].entryType).toBe("agency_fee")

    // Past the last page: no rows, but the total still says how many exist.
    const beyond = await request(app)
      .get("/trust-report/entries?range=all-time&limit=2&offset=10")
      .set("Cookie", cookie)
    expect(beyond.body).toEqual({ rows: [], total: 4, limit: 2, offset: 10 })
  })

  it.each([
    ["this-month", "day"],
    ["last-3-months", "week"],
    ["ytd", "month"],
    ["all-time", "month"],
  ])("summary describes the %s range it covers", async (range, granularity) => {
    const { cookie } = await setupOrg()

    const { body } = await request(app)
      .get(`/trust-report/summary?range=${range}`)
      .set("Cookie", cookie)
    expect(body.granularity).toBe(granularity)
    expect(body.rangeEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const [year, month] = body.rangeEnd.split("-").map(Number)
    const expectedStart = {
      "this-month": new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10),
      "last-3-months": new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10),
      ytd: `${year}-01-01`,
      "all-time": null,
    }[range]
    expect(body.rangeStart).toBe(expectedStart)
  })

  it.each([
    ["this-month", 1],
    ["last-3-months", 7],
  ])("%s series has a point for every bucket, idle ones included", async (range, stepDays) => {
    const { org, cookie, client, policy } = await setupOrg()

    // Long before either range, so it is opening balance and nothing else.
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "in",
      amount: "40.00",
      createdAt: new Date("2020-01-15T12:00:00.000Z"),
    })
    await insertEntry({
      orgId: org.id,
      clientId: client.id,
      policyId: policy.id,
      direction: "out",
      amount: "15.00",
      createdAt: new Date(),
    })

    const { body: summary } = await request(app)
      .get(`/trust-report/summary?range=${range}`)
      .set("Cookie", cookie)
    expect(summary).toMatchObject({
      openingBalance: "40.00",
      totalIn: "0.00",
      totalOut: "15.00",
      closingBalance: "25.00",
    })

    const { body: series } = await request(app)
      .get(`/trust-report/series?range=${range}`)
      .set("Cookie", cookie)
    const day = (iso: string) => Date.parse(iso) / 86_400_000
    const starts = series.map((p: { bucketStart: string }) => day(p.bucketStart))

    // First bucket holds rangeStart, last holds rangeEnd, no gaps between.
    expect(starts[0]).toBeLessThanOrEqual(day(summary.rangeStart))
    expect(starts[0] + stepDays).toBeGreaterThan(day(summary.rangeStart))
    expect(starts.at(-1)).toBeLessThanOrEqual(day(summary.rangeEnd))
    expect(starts.at(-1) + stepDays).toBeGreaterThan(day(summary.rangeEnd))
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBe(stepDays)

    for (const idle of series.slice(0, -1)) {
      expect(idle).toMatchObject({ balance: "40.00", in: "0.00", out: "0.00" })
    }
    expect(series.at(-1)).toMatchObject({ balance: "25.00", in: "0.00", out: "15.00" })
  })

  it("joins display fields onto entries and filters by itemType and carrierId", async () => {
    const { org, cookie } = await setupOrg()
    const person = await ctx.person({ orgId: org.id, firstName: "Ada", lastName: "Lovelace" })
    const client = await ctx.client({ orgId: org.id, namedInsuredId: person.id })
    const carrier = await ctx.carrier({ orgId: org.id, name: "Sweep Carrier" })
    const other = await ctx.carrier({ orgId: org.id, name: "Other Carrier" })
    const policy = await ctx.policy({
      orgId: org.id,
      clientId: client.id,
      carrierId: carrier.id,
    })

    // Through the real API, so the rows carry the invoice items a payment does.
    const invoice = await request(app)
      .post("/invoices")
      .set("Cookie", cookie)
      .send({
        policyId: policy.id,
        items: [
          { category: "sweep", type: "new_business_sweep", amount: 80 },
          { category: "agency", type: "new_business_fee", amount: 20 },
        ],
      })
    expect(invoice.status).toBe(201)
    const payment = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.body.id, method: "cash", amount: 100 })
    expect(payment.status).toBe(201)

    const entries = async (query = "") => {
      const res = await request(app).get(`/trust-report/entries?${query}`).set("Cookie", cookie)
      expect(res.status).toBe(200)
      return res.body
    }

    const all = await entries()
    expect(all.total).toBe(3)
    for (const row of all.rows) {
      expect(row).toMatchObject({
        clientId: client.id,
        clientName: "Ada Lovelace",
        policyId: policy.id,
        policyNumber: policy.policyNumber,
      })
    }
    const received = all.rows.find((r: { entryType: string }) => r.entryType === "payment_received")
    expect(received).toMatchObject({ itemType: null, carrierId: null, carrierName: null })

    const sweeps = await entries("itemType=new_business_sweep")
    expect(sweeps.total).toBe(1)
    expect(sweeps.rows[0]).toMatchObject({
      entryType: "carrier_sweep",
      amount: "80.00",
      itemType: "new_business_sweep",
      carrierId: carrier.id,
      carrierName: "Sweep Carrier",
    })

    const byCarrier = await entries(`carrierId=${carrier.id}`)
    expect(byCarrier.rows).toEqual(sweeps.rows)
    expect(await entries(`carrierId=${other.id}`)).toMatchObject({ rows: [], total: 0 })
  })
})
