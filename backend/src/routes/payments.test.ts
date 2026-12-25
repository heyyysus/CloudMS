import request from "supertest"
import { afterEach, describe, expect, it } from "vitest"
import app from "../app"
import { MISSING_ROW_ID, TestContext } from "./testHelpers"
import type { UserRole } from "../types"

const ctx = new TestContext()
afterEach(() => ctx.cleanup())

async function authed(prefix: string, role: UserRole = "staff") {
  const user = await ctx.user(prefix, role)
  const cookie = await ctx.cookie(user.id)
  return { user, cookie }
}

// Creates an open invoice via the API and returns its body. Defaults to a
// $300 sweep + $100 fee = $400 total.
async function makeInvoice(
  cookie: string,
  policyId: string,
  items: { category: string; type: string; carrierId?: string; amount: number }[] = [
    { category: "sweep", type: "new_business_sweep", amount: 300 },
    { category: "agency", type: "new_business_fee", amount: 100 },
  ]
) {
  const res = await request(app).post("/invoices").set("Cookie", cookie).send({ policyId, items })
  expect(res.status).toBe(201)
  return res.body
}

interface LogRow {
  logNumber: number
  body: string
  author: { id: string }
}

// Accounting writes are auto-logged to the policy. Newest first (logNumber
// descending), per GET /policy-logs.
async function policyLogs(policyId: string, cookie: string): Promise<LogRow[]> {
  const res = await request(app).get(`/policy-logs?policyId=${policyId}`).set("Cookie", cookie)
  expect(res.status).toBe(200)
  return res.body
}

describe("POST /payments (concurrent)", () => {
  it("applies at most the invoice total across parallel payments", async () => {
    const { cookie } = await authed("pay-race")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id, [
      { category: "agency", type: "new_business_fee", amount: 10 },
    ])

    // Ten $4 payments at once against a $10 invoice. Serialized, the third
    // settles it and the other seven find it closed.
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post("/payments")
          .set("Cookie", cookie)
          .send({ invoiceId: invoice.id, method: "cash", amount: 4 })
      )
    )
    const accepted = responses.filter((r) => r.status === 201)
    expect(accepted).toHaveLength(3)
    expect(responses.filter((r) => r.status === 409)).toHaveLength(7)
    const applied = accepted.reduce((sum, r) => sum + Number(r.body.amountApplied), 0)
    expect(applied).toBe(10)
    expect(accepted.filter((r) => r.body.invoiceClosed)).toHaveLength(1)

    const invAfter = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(invAfter.body.status).toBe("closed")
    expect(invAfter.body.amountPaid).toBe("10.00")

    // +10 in, -10 fee: nothing left in trust, nothing over-credited.
    const balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
  })

  it("voids a payment once when the same void is sent in parallel", async () => {
    const { cookie } = await authed("void-race", "admin")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id, [
      { category: "agency", type: "new_business_fee", amount: 10 },
    ])
    const paid = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 10 })
    expect(paid.status).toBe(201)

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).post(`/payments/${paid.body.payment.id}/void`).set("Cookie", cookie).send({})
      )
    )
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1)
    expect(responses.filter((r) => r.status === 409)).toHaveLength(4)

    const balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
  })
})

describe("POST /payments (full payment)", () => {
  it("closes the invoice, mints a receipt, and nets the trust account to zero", async () => {
    const { cookie } = await authed("pay-full")
    const carrier = await ctx.carrier({ name: "Geico" })
    const policy = await ctx.policy({ carrierId: carrier.id })
    const invoice = await makeInvoice(cookie, policy.id)

    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400, note: "Cash payment #1" })
    expect(res.status).toBe(201)
    // Response is the receipt.
    expect(res.body.receiptNumber).toBe(1)
    expect(res.body.amountApplied).toBe("400.00")
    expect(res.body.changeGiven).toBe("0.00")
    expect(res.body.amountDueAfter).toBe("0.00")
    expect(res.body.invoiceClosed).toBe(true)
    expect(res.body.payment.method).toBe("cash")
    expect(res.body.payment.note).toBe("Cash payment #1")

    const invAfter = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(invAfter.body.status).toBe("closed")
    expect(invAfter.body.amountPaid).toBe("400.00")

    // Trust ledger: +400 in, -300 sweep, -100 fee => balance 0.
    const ledger = await request(app)
      .get(`/trust-ledger?policyId=${policy.id}`)
      .set("Cookie", cookie)
    const byType = ledger.body.reduce((acc: Record<string, number>, e: { entryType: string }) => {
      acc[e.entryType] = (acc[e.entryType] ?? 0) + 1
      return acc
    }, {})
    expect(byType).toMatchObject({ payment_received: 1, carrier_sweep: 1, agency_fee: 1 })
    const sweepEntry = ledger.body.find(
      (e: { entryType: string }) => e.entryType === "carrier_sweep"
    )
    expect(sweepEntry.carrierId).toBe(carrier.id)
    expect(sweepEntry.amount).toBe("300.00")

    const balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
  })

  it("records change on an overpayment and still closes the invoice", async () => {
    const { cookie } = await authed("pay-over")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 500 })
    expect(res.status).toBe(201)
    expect(res.body.amountApplied).toBe("400.00")
    expect(res.body.changeGiven).toBe("100.00")
    expect(res.body.invoiceClosed).toBe(true)
    // Nested (relational) money fields are canonical decimals (500 == 500.00).
    expect(Number(res.body.payment.amount)).toBe(500)

    // Change is handed back, never held in trust: balance still nets to 0.
    const balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
  })
})

describe("POST /payments (installments)", () => {
  it("keeps the invoice open on a partial payment, then closes it on full payment", async () => {
    const { cookie } = await authed("pay-installment")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    const first = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "check", amount: 150 })
    expect(first.status).toBe(201)
    expect(first.body.amountApplied).toBe("150.00")
    expect(first.body.amountDueAfter).toBe("250.00")
    expect(first.body.invoiceClosed).toBe(false)

    // Partial payment: money sits in trust, nothing swept yet.
    let balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("150.00")
    let ledger = await request(app).get(`/trust-ledger?policyId=${policy.id}`).set("Cookie", cookie)
    expect(
      ledger.body.every((e: { entryType: string }) => e.entryType === "payment_received")
    ).toBe(true)

    const second = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "debit_card", amount: 250 })
    expect(second.body.invoiceClosed).toBe(true)
    expect(second.body.amountDueAfter).toBe("0.00")

    const invAfter = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(invAfter.body.status).toBe("closed")

    // Now fully collected and swept => balance 0.
    balance = await request(app).get(`/trust-balance?policyId=${policy.id}`).set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
    ledger = await request(app).get(`/trust-ledger?policyId=${policy.id}`).set("Cookie", cookie)
    // 2 payments in + 1 sweep out + 1 fee out.
    expect(ledger.body).toHaveLength(4)
  })
})

describe("accounting activity is written to the policy log", () => {
  it("logs each installment with the balance it left behind", async () => {
    const { user, cookie } = await authed("pay-log-installment")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "check", amount: 150 })
    await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 250 })

    const logs = await policyLogs(policy.id, cookie)
    // Newest first: closing payment, partial payment, invoice creation.
    expect(logs.map((l) => l.logNumber)).toEqual([3, 2, 1])
    expect(logs.every((l) => l.author.id === user.id)).toBe(true)
    expect(logs[1].body).toBe(
      `Payment of $150.00 by check on invoice #${invoice.invoiceNumber} — $150.00 applied, $250.00 still due.`
    )
    expect(logs[0].body).toBe(
      `Payment of $250.00 by cash on invoice #${invoice.invoiceNumber} — $250.00 applied, invoice paid in full and closed.`
    )
  })

  it("logs the change handed back on an overpayment", async () => {
    const { cookie } = await authed("pay-log-change")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 500 })

    const logs = await policyLogs(policy.id, cookie)
    expect(logs[0].body).toBe(
      `Payment of $500.00 by cash on invoice #${invoice.invoiceNumber} — $400.00 applied, $100.00 change given, invoice paid in full and closed.`
    )
  })

  it("logs a void, naming the payment and the reopened balance", async () => {
    const { cookie } = await authed("pay-log-void", "admin")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    const receipt = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "credit_card", amount: 400 })
    const paymentId = receipt.body.paymentId

    const voided = await request(app)
      .post(`/payments/${paymentId}/void`)
      .set("Cookie", cookie)
      .send({ reason: "card chargeback" })
    expect(voided.status).toBe(200)

    const logs = await policyLogs(policy.id, cookie)
    expect(logs.map((l) => l.logNumber)).toEqual([3, 2, 1])
    expect(logs[0].body).toBe(
      `Payment #${paymentId} of $400.00 by credit card on invoice #${invoice.invoiceNumber} voided — $400.00 reversed, invoice reopened with $400.00 now due. Reason: card chargeback.`
    )
  })

  it("writes no log when a payment is refused", async () => {
    const { cookie } = await authed("pay-log-refused")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)

    await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })
    const before = await policyLogs(policy.id, cookie)

    // The invoice is closed now, so a second payment is refused inside the
    // transaction - nothing may be logged.
    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 50 })
    expect(res.status).toBe(409)

    const after = await policyLogs(policy.id, cookie)
    expect(after.map((l) => l.logNumber)).toEqual(before.map((l) => l.logNumber))
  })
})

describe("POST /payments (errors)", () => {
  it("returns 401 without a cookie", async () => {
    expect(
      (await request(app).post("/payments").send({ invoiceId: "1", method: "cash", amount: 1 }))
        .status
    ).toBe(401)
  })

  it("returns 404 for a nonexistent invoice", async () => {
    const { cookie } = await authed("pay-404")
    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: MISSING_ROW_ID, method: "cash", amount: 10 })
    expect(res.status).toBe(404)
  })

  it("returns 409 when paying an already-closed invoice", async () => {
    const { cookie } = await authed("pay-closed")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })

    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 50 })
    expect(res.status).toBe(409)
  })

  it("returns 404 for another org's invoice", async () => {
    const { cookie } = await authed("pay-wrongorg")
    const other = await ctx.org()
    const otherUser = await ctx.user("pay-wrongorg-other", "staff", other.id)
    const otherCookie = await ctx.cookie(otherUser.id, other.id)
    const theirPolicy = await ctx.policy({ orgId: other.id })
    const theirInvoice = await makeInvoice(otherCookie, theirPolicy.id)

    const res = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: theirInvoice.id, method: "cash", amount: 10 })
    expect(res.status).toBe(404)
  })
})

describe("POST /payments/:id/void", () => {
  it("refuses a staff user (403)", async () => {
    const { cookie } = await authed("pay-void-staff")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    const receipt = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })
    const paymentId = receipt.body.payment.id

    const res = await request(app)
      .post(`/payments/${paymentId}/void`)
      .set("Cookie", cookie)
      .send({})
    expect(res.status).toBe(403)

    // Nothing reversed: the invoice is still closed by that payment.
    const after = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(after.body.status).toBe("closed")
  })

  it("reverses the payment, reopens the invoice, and nets the trust ledger to zero", async () => {
    const { cookie } = await authed("pay-void", "admin")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    const receipt = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })
    const paymentId = receipt.body.payment.id

    const res = await request(app)
      .post(`/payments/${paymentId}/void`)
      .set("Cookie", cookie)
      .send({ reason: "wrong amount" })
    expect(res.status).toBe(200)
    expect(res.body.voidedAt).toBeTruthy()
    expect(res.body.voidReason).toBe("wrong amount")

    const invAfter = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(invAfter.body.status).toBe("open")
    expect(invAfter.body.amountPaid).toBe("0.00")

    // payment in/out + sweep out/in + fee out/in all cancel.
    const balance = await request(app)
      .get(`/trust-balance?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")

    // The invoice can be paid again after the void.
    const repay = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "credit_card", amount: 400 })
    expect(repay.status).toBe(201)
    expect(repay.body.invoiceClosed).toBe(true)
  })

  it("returns 409 when voiding an already-voided payment", async () => {
    const { cookie } = await authed("pay-void-twice", "admin")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    const receipt = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })
    const paymentId = receipt.body.payment.id
    await request(app).post(`/payments/${paymentId}/void`).set("Cookie", cookie).send({})

    const res = await request(app)
      .post(`/payments/${paymentId}/void`)
      .set("Cookie", cookie)
      .send({})
    expect(res.status).toBe(409)
  })

  it("returns 404 for a nonexistent payment", async () => {
    const { cookie } = await authed("pay-void-404", "admin")
    expect(
      (await request(app).post(`/payments/${MISSING_ROW_ID}/void`).set("Cookie", cookie).send({}))
        .status
    ).toBe(404)
  })

  it("returns 404 for another org's payment", async () => {
    const { cookie } = await authed("pay-void-wrongorg", "admin")
    const other = await ctx.org()
    const otherUser = await ctx.user("pay-void-wrongorg-other", "staff", other.id)
    const otherCookie = await ctx.cookie(otherUser.id, other.id)
    const theirPolicy = await ctx.policy({ orgId: other.id })
    const theirInvoice = await makeInvoice(otherCookie, theirPolicy.id)
    const theirReceipt = await request(app)
      .post("/payments")
      .set("Cookie", otherCookie)
      .send({ invoiceId: theirInvoice.id, method: "cash", amount: 400 })

    const res = await request(app)
      .post(`/payments/${theirReceipt.body.payment.id}/void`)
      .set("Cookie", cookie)
      .send({})
    expect(res.status).toBe(404)
  })
})

describe("wrong-org reads", () => {
  it("hides another org's payments, receipts and trust ledger, and zeroes the balance", async () => {
    const { cookie } = await authed("pay-wrongorg-read")
    const other = await ctx.org()
    const otherUser = await ctx.user("pay-wrongorg-read-other", "staff", other.id)
    const otherCookie = await ctx.cookie(otherUser.id, other.id)
    const theirPolicy = await ctx.policy({ orgId: other.id })
    const theirInvoice = await makeInvoice(otherCookie, theirPolicy.id)
    const theirReceipt = await request(app)
      .post("/payments")
      .set("Cookie", otherCookie)
      .send({ invoiceId: theirInvoice.id, method: "cash", amount: 400 })
    expect(theirReceipt.status).toBe(201)

    expect(
      (await request(app).get(`/payments?policyId=${theirPolicy.id}`).set("Cookie", cookie)).body
    ).toEqual([])
    expect(
      (await request(app).get(`/receipts?policyId=${theirPolicy.id}`).set("Cookie", cookie)).body
    ).toEqual([])
    expect(
      (await request(app).get(`/trust-ledger?policyId=${theirPolicy.id}`).set("Cookie", cookie))
        .body
    ).toEqual([])
    const balance = await request(app)
      .get(`/trust-balance?policyId=${theirPolicy.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")

    expect(
      (await request(app).get(`/payments/${theirReceipt.body.payment.id}`).set("Cookie", cookie))
        .status
    ).toBe(404)
    expect(
      (await request(app).get(`/receipts/${theirReceipt.body.id}`).set("Cookie", cookie)).status
    ).toBe(404)
  })
})

describe("GET /payments and /receipts (searchable by client)", () => {
  it("lists a client's payments and receipts across policies", async () => {
    const { cookie } = await authed("acct-by-client")
    const client = await ctx.client()
    const policyA = await ctx.policy({ clientId: client.id })
    const policyB = await ctx.policy({ clientId: client.id })

    for (const policyId of [policyA.id, policyB.id]) {
      const inv = await makeInvoice(cookie, policyId, [
        { category: "agency", type: "new_business_fee", amount: 50 },
      ])
      await request(app)
        .post("/payments")
        .set("Cookie", cookie)
        .send({ invoiceId: inv.id, method: "cash", amount: 50 })
    }

    const payments = await request(app).get(`/payments?clientId=${client.id}`).set("Cookie", cookie)
    expect(payments.status).toBe(200)
    expect(payments.body).toHaveLength(2)

    const receipts = await request(app).get(`/receipts?clientId=${client.id}`).set("Cookie", cookie)
    expect(receipts.body).toHaveLength(2)

    const balance = await request(app)
      .get(`/trust-balance?clientId=${client.id}`)
      .set("Cookie", cookie)
    expect(balance.body.balance).toBe("0.00")
  })

  it("has no PATCH or DELETE route for a payment", async () => {
    const { cookie } = await authed("pay-immutable")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    const receipt = await request(app)
      .post("/payments")
      .set("Cookie", cookie)
      .send({ invoiceId: invoice.id, method: "cash", amount: 400 })
    const paymentId = receipt.body.payment.id

    expect(
      (await request(app).patch(`/payments/${paymentId}`).set("Cookie", cookie).send({})).status
    ).toBe(404)
    expect((await request(app).delete(`/payments/${paymentId}`).set("Cookie", cookie)).status).toBe(
      404
    )
  })
})

describe("POST /payments amount validation", () => {
  it("rejects sub-cent and out-of-range amounts with 400", async () => {
    const { cookie } = await authed("pay-badamount")
    const policy = await ctx.policy()
    const invoice = await makeInvoice(cookie, policy.id)
    for (const amount of [0.004, "4.005", 10_000_000_000]) {
      const res = await request(app)
        .post("/payments")
        .set("Cookie", cookie)
        .send({ invoiceId: invoice.id, method: "cash", amount })
      expect(res.status, String(amount)).toBe(400)
    }
    const inv = await request(app).get(`/invoices/${invoice.id}`).set("Cookie", cookie)
    expect(inv.body.amountPaid).toBe("0.00")
  })
})
