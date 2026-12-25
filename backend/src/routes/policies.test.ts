import request from "supertest"
import { afterEach, describe, expect, it, vi } from "vitest"
import app from "../app"
import { R2NotConfiguredError, putObject } from "../storage/r2"
import { MISSING_ROW_ID, TestContext } from "./testHelpers"

// The policy change form (PATCH /policies/:id's auto-generated log +
// attachment) uploads its PDF through storage/r2's putObject. Mocked here so
// tests don't need real R2 credentials; individual tests override this to
// exercise the "R2 unavailable" path.
vi.mock("../storage/r2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../storage/r2")>()
  return { ...actual, putObject: vi.fn().mockResolvedValue(undefined) }
})

const ctx = new TestContext()
afterEach(() => {
  vi.mocked(putObject).mockReset().mockResolvedValue(undefined)
  return ctx.cleanup()
})

describe("GET /policies", () => {
  it("returns 401 without a cookie", async () => {
    expect((await request(app).get("/policies")).status).toBe(401)
  })

  it("lists policies", async () => {
    const user = await ctx.user("policies-list")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    const res = await request(app).get("/policies").set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.some((p: { id: string }) => p.id === policy.id)).toBe(true)
  })

  it("filters by clientId", async () => {
    const user = await ctx.user("policies-filter")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const policyA = await ctx.policy({ clientId: client.id })
    await ctx.policy()

    const res = await request(app).get(`/policies?clientId=${client.id}`).set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.map((p: { id: string }) => p.id)).toEqual([policyA.id])
  })
})

describe("GET /policies/:id", () => {
  it("returns a policy with nested client, carrier, and vehicles", async () => {
    const user = await ctx.user("policies-get")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    await ctx.vehicle({ policyId: policy.id })

    const res = await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.client.id).toBe(policy.clientId)
    expect(res.body.carrier.id).toBe(policy.carrierId)
    expect(res.body.vehicles).toHaveLength(1)
  })

  it("returns 404 for an unknown id", async () => {
    const user = await ctx.user("policies-404")
    const cookie = await ctx.cookie(user.id)
    expect(
      (await request(app).get(`/policies/${MISSING_ROW_ID}`).set("Cookie", cookie)).status
    ).toBe(404)
  })

  it("does not see a policy from another org", async () => {
    const user = await ctx.user("policies-wrongorg", "admin")
    const cookie = await ctx.cookie(user.id)
    const other = await ctx.org()
    const policy = await ctx.policy({ orgId: other.id })

    const list = await request(app).get("/policies").set("Cookie", cookie)
    expect(list.body.some((p: { id: string }) => p.id === policy.id)).toBe(false)
    expect((await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)).status).toBe(
      404
    )
    expect(
      (
        await request(app)
          .patch(`/policies/${policy.id}`)
          .set("Cookie", cookie)
          .send({ status: "active" })
      ).status
    ).toBe(404)
    expect((await request(app).delete(`/policies/${policy.id}`).set("Cookie", cookie)).status).toBe(
      404
    )
  })
})

describe("POST /policies", () => {
  it("creates a policy", async () => {
    const user = await ctx.user("policies-create")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    const res = await request(app).post("/policies").set("Cookie", cookie).send({
      clientId: client.id,
      carrierId: carrier.id,
      policyNumber: "TESTPOL-001",
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
    })
    expect(res.status).toBe(201)
    ctx.track("policy", res.body.id)
  })

  it("returns 409 for a duplicate policy number", async () => {
    const user = await ctx.user("policies-dup")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    const res = await request(app).post("/policies").set("Cookie", cookie).send({
      clientId: client.id,
      carrierId: carrier.id,
      policyNumber: policy.policyNumber,
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
    })
    expect(res.status).toBe(409)
  })

  it("allows the same policy number in a different org", async () => {
    const user = await ctx.user("policies-dup-otherorg")
    const cookie = await ctx.cookie(user.id)
    const other = await ctx.org()
    const theirs = await ctx.policy({ orgId: other.id })
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    const res = await request(app).post("/policies").set("Cookie", cookie).send({
      clientId: client.id,
      carrierId: carrier.id,
      policyNumber: theirs.policyNumber,
      effectiveDate: "2026-01-01",
      expirationDate: "2027-01-01",
    })
    expect(res.status).toBe(201)
    ctx.track("policy", res.body.id)
  })

  it("returns 400 for an invalid effectiveDate", async () => {
    const user = await ctx.user("policies-baddate")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    const res = await request(app).post("/policies").set("Cookie", cookie).send({
      clientId: client.id,
      carrierId: carrier.id,
      policyNumber: "TESTPOL-002",
      effectiveDate: "not-a-date",
      expirationDate: "2027-01-01",
    })
    expect(res.status).toBe(400)
  })

  it("returns 400 when expirationDate is not after effectiveDate", async () => {
    const user = await ctx.user("policies-dateorder")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    for (const expirationDate of ["2025-12-31", "2026-01-01"]) {
      const res = await request(app).post("/policies").set("Cookie", cookie).send({
        clientId: client.id,
        carrierId: carrier.id,
        policyNumber: "TESTPOL-003",
        effectiveDate: "2026-01-01",
        expirationDate,
      })
      expect(res.status, expirationDate).toBe(400)
      expect(res.body.error).toBe("Expiration date must be after the effective date")
    }
  })

  it("treats a blank dlNumber for a new driver as not provided", async () => {
    const user = await ctx.user("policies-create-blankdl")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const carrier = await ctx.carrier()

    const res = await request(app)
      .post("/policies")
      .set("Cookie", cookie)
      .send({
        clientId: client.id,
        carrierId: carrier.id,
        policyNumber: "TESTPOL-003",
        effectiveDate: "2026-01-01",
        expirationDate: "2027-01-01",
        drivers: [
          {
            kind: "new",
            person: {
              firstName: "Blank",
              lastName: "DL",
              dateOfBirth: "1990-01-01",
              gender: "m",
              relationToInsured: "self",
            },
            dlNumber: "",
          },
        ],
      })
    expect(res.status).toBe(201)
    ctx.track("policy", res.body.id)
    expect(res.body.policyDrivers).toHaveLength(1)
    expect(res.body.policyDrivers[0].driver.dlNumber).toBeNull()
  })
})

describe("PATCH /policies/:id", () => {
  it("updates a scalar field and returns the detail shape", async () => {
    const user = await ctx.user("policies-update")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ status: "pending" })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe("active")
    expect(res.body.client.id).toBe(policy.clientId)
    expect(res.body.carrier.id).toBe(policy.carrierId)
    expect(res.body.vehicles).toEqual([])
  })

  it("returns 400 when one patched date crosses the stored other one", async () => {
    const user = await ctx.user("policies-update-dateorder")
    const cookie = await ctx.cookie(user.id)
    // Fixture term: 2026-01-01 to 2027-01-01.
    const policy = await ctx.policy()

    const early = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ expirationDate: "2025-12-31" })
    expect(early.status).toBe(400)
    expect(early.body.error).toBe("Expiration date must be after the effective date")

    const late = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ effectiveDate: "2027-06-01" })
    expect(late.status).toBe(400)

    const both = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ effectiveDate: "2027-06-01", expirationDate: "2028-06-01" })
    expect(both.status).toBe(200)
    expect(both.body.expirationDate).toBe("2028-06-01")
  })

  it("replaces vehicles and drivers when both keys are present", async () => {
    const user = await ctx.user("policies-update-nested")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    await ctx.vehicle({ policyId: policy.id })
    const person = await ctx.person()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({
        vehicles: [
          {
            vin: "PATCHVN0000000001",
            make: "Ford",
            model: "Focus",
            year: 2019,
            garagingZip: "10001",
          },
        ],
        drivers: [{ kind: "existing", personId: person.id, dlNumber: "PATCH-DL-1" }],
      })

    expect(res.status).toBe(200)
    expect(res.body.vehicles).toHaveLength(1)
    expect(res.body.vehicles[0].vin).toBe("PATCHVN0000000001")
    expect(res.body.policyDrivers).toHaveLength(1)
    expect(res.body.policyDrivers[0].driver.person.id).toBe(person.id)
  })

  it("clears vehicles and drivers when given empty arrays, without deleting the underlying person", async () => {
    const user = await ctx.user("policies-update-clear")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    await ctx.vehicle({ policyId: policy.id })
    const { person } = await ctx.driverLink(policy.id)

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ vehicles: [], drivers: [] })

    expect(res.status).toBe(200)
    expect(res.body.vehicles).toHaveLength(0)
    expect(res.body.policyDrivers).toHaveLength(0)

    const personCheck = await request(app).get(`/persons/${person.id}`).set("Cookie", cookie)
    expect(personCheck.status).toBe(200)
  })

  it("leaves vehicles untouched when the key is omitted", async () => {
    const user = await ctx.user("policies-update-omit")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const vehicle = await ctx.vehicle({ policyId: policy.id })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })

    expect(res.status).toBe(200)
    expect(res.body.vehicles).toHaveLength(1)
    expect(res.body.vehicles[0].id).toBe(vehicle.id)
  })

  it("returns 400 for a duplicate VIN within the payload", async () => {
    const user = await ctx.user("policies-update-dupvin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({
        vehicles: [
          {
            vin: "PATCHVN0000000002",
            make: "Ford",
            model: "Focus",
            year: 2019,
            garagingZip: "10001",
          },
          {
            vin: "PATCHVN0000000002",
            make: "Ford",
            model: "Focus",
            year: 2019,
            garagingZip: "10001",
          },
        ],
      })
    expect(res.status).toBe(400)
  })

  it("returns 409 when patched policyNumber collides with another policy", async () => {
    const user = await ctx.user("policies-update-dupnum")
    const cookie = await ctx.cookie(user.id)
    const existing = await ctx.policy()
    const policy = await ctx.policy()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ policyNumber: existing.policyNumber })
    expect(res.status).toBe(409)
  })

  it("allows adding a driver without a dlNumber", async () => {
    const user = await ctx.user("policies-update-nodl")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const person = await ctx.person()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ drivers: [{ kind: "existing", personId: person.id }] })
    expect(res.status).toBe(200)
    expect(res.body.policyDrivers).toHaveLength(1)
    expect(res.body.policyDrivers[0].driver.dlNumber).toBeNull()
  })

  it("treats a whitespace-only dlNumber as not provided", async () => {
    const user = await ctx.user("policies-update-blankdl")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const person = await ctx.person()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ drivers: [{ kind: "existing", personId: person.id, dlNumber: "   " }] })
    expect(res.status).toBe(200)
    expect(res.body.policyDrivers).toHaveLength(1)
    expect(res.body.policyDrivers[0].driver.dlNumber).toBeNull()
  })

  it("returns 400 when an existing driver spec references an unknown person", async () => {
    const user = await ctx.user("policies-update-baddriver")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ drivers: [{ kind: "existing", personId: MISSING_ROW_ID }] })
    expect(res.status).toBe(400)
  })

  it("returns 404 for an unknown id", async () => {
    const user = await ctx.user("policies-update-404")
    const cookie = await ctx.cookie(user.id)

    const res = await request(app)
      .patch(`/policies/${MISSING_ROW_ID}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(res.status).toBe(404)
  })

  it("rejects a PATCH repointing clientId at another org's client", async () => {
    const user = await ctx.user("policies-crossorg-client")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const other = await ctx.org()
    const theirClient = await ctx.client({ orgId: other.id })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ clientId: theirClient.id })
    expect(res.status).toBe(400)

    const after = await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)
    expect(after.body.client.id).toBe(policy.clientId)
  })

  it("rejects a PATCH repointing carrierId at another org's carrier", async () => {
    const user = await ctx.user("policies-crossorg-carrier")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const other = await ctx.org()
    const theirCarrier = await ctx.carrier({ orgId: other.id })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ carrierId: theirCarrier.id })
    expect(res.status).toBe(400)

    const after = await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)
    expect(after.body.carrier.id).toBe(policy.carrierId)
  })
})

describe("PATCH /policies/:id date order", () => {
  // Each PATCH alone keeps the stored term valid; applied together the term
  // inverts. Without a row lock both read the same stored dates and both win.
  it("never stores inverted dates from two concurrent single-date PATCHes", async () => {
    const user = await ctx.user("policies-date-race")
    const cookie = await ctx.cookie(user.id)

    for (let round = 0; round < 5; round++) {
      // Fixture term: 2026-01-01 to 2027-01-01.
      const policy = await ctx.policy()
      const responses = await Promise.all([
        request(app)
          .patch(`/policies/${policy.id}`)
          .set("Cookie", cookie)
          .send({ effectiveDate: "2026-09-01" }),
        request(app)
          .patch(`/policies/${policy.id}`)
          .set("Cookie", cookie)
          .send({ expirationDate: "2026-06-01" }),
      ])
      expect(responses.map((res) => res.status).sort(), `round ${round}`).toEqual([200, 400])

      const stored = await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)
      expect(stored.body.expirationDate > stored.body.effectiveDate, `round ${round}`).toBe(true)
    }
  })

  it("leaves a policy stored with inverted dates editable when no date changes", async () => {
    const user = await ctx.user("policies-legacy-dates")
    const cookie = await ctx.cookie(user.id)
    // createAutoPolicy (unlike the route) applies no date rule, so this is the
    // row an older build could have stored.
    const policy = await ctx.policy({
      effectiveDate: "2026-06-01",
      expirationDate: "2026-01-01",
      status: "pending",
    })

    const statusOnly = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(statusOnly.status).toBe(200)
    expect(statusOnly.body.status).toBe("active")

    // The Endorse form resends both dates with every save.
    const resent = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ effectiveDate: "2026-06-01", expirationDate: "2026-01-01", status: "cancelled" })
    expect(resent.status).toBe(200)
    expect(resent.body.status).toBe("cancelled")
  })

  it("still checks a policy stored with inverted dates once a date changes", async () => {
    const user = await ctx.user("policies-legacy-dates-change")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ effectiveDate: "2026-06-01", expirationDate: "2026-01-01" })

    const stillInverted = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ expirationDate: "2026-03-01" })
    expect(stillInverted.status).toBe(400)
    expect(stillInverted.body.error).toBe("Expiration date must be after the effective date")

    const repaired = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ expirationDate: "2026-12-01" })
    expect(repaired.status).toBe(200)
    expect(repaired.body.expirationDate).toBe("2026-12-01")
  })
})

describe("PATCH /policies/:id nested VIN rules", () => {
  const vehicleBody = (vin: string, extra: Record<string, unknown> = {}) => ({
    vin,
    make: "Ford",
    model: "Focus",
    year: 2015,
    garagingZip: "10001",
    ...extra,
  })

  it("accepts an endorsement that resends a stored VIN the rules would reject", async () => {
    const user = await ctx.user("policies-legacy-vin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    // Stored before the VIN rules existed: one partial, one empty.
    await ctx.vehicle({ policyId: policy.id, vin: "Short1", year: 2015 })
    await ctx.vehicle({ policyId: policy.id, vin: "", year: 2015 })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({
        // The form upcases what it resends; that is still the stored VIN.
        vehicles: [
          vehicleBody("SHORT1", { coverageColl: "500" }),
          vehicleBody(""),
          vehicleBody("patchvn0000000003"),
        ],
      })

    expect(res.status).toBe(200)
    const vins = res.body.vehicles.map((v: { vin: string }) => v.vin).sort()
    expect(vins).toEqual(["", "PATCHVN0000000003", "Short1"])
  })

  it("returns 400 for a VIN the request changes to an invalid one", async () => {
    const user = await ctx.user("policies-changed-vin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    await ctx.vehicle({ policyId: policy.id, vin: "SHORT1", year: 2015 })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ vehicles: [vehicleBody("SHORT2")] })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe("A VIN is 17 characters")

    const after = await request(app).get(`/policies/${policy.id}`).set("Cookie", cookie)
    expect(after.body.vehicles.map((v: { vin: string }) => v.vin)).toEqual(["SHORT1"])
  })

  it("accepts a short VIN only with pre1981 and a model year before 1981", async () => {
    const user = await ctx.user("policies-pre1981")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const patch = (vehicle: Record<string, unknown>) =>
      request(app)
        .patch(`/policies/${policy.id}`)
        .set("Cookie", cookie)
        .send({ vehicles: [vehicle] })

    const unflagged = await patch(vehicleBody("194675s123456", { year: 1967 }))
    expect(unflagged.status).toBe(400)

    const modern = await patch(vehicleBody("194675S123456", { year: 1981, pre1981: true }))
    expect(modern.status).toBe(400)
    expect(modern.body.error).toBe(
      "Only a vehicle with a model year before 1981 can be marked pre-1981"
    )

    const flagged = await patch(vehicleBody("194675s123456", { year: 1967, pre1981: true }))
    expect(flagged.status).toBe(200)
    expect(flagged.body.vehicles[0].vin).toBe("194675S123456")
    expect(flagged.body.vehicles[0]).not.toHaveProperty("pre1981")
  })

  it("stops accepting a pre-1981 VIN once the vehicle's year moves to 1981 or later", async () => {
    const user = await ctx.user("policies-pre1981-year")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    await ctx.vehicle({ policyId: policy.id, vin: "194675S123456", year: 1967 })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ vehicles: [vehicleBody("194675S123456", { year: 1990 })] })
    expect(res.status).toBe(400)
  })
})

describe("POST /policies nested VIN rules", () => {
  it("accepts a pre-1981 vehicle and rejects the flag on a modern one", async () => {
    const user = await ctx.user("policies-create-pre1981")
    const cookie = await ctx.cookie(user.id)
    const client = await ctx.client()
    const carrier = await ctx.carrier()
    const create = (policyNumber: string, vehicle: Record<string, unknown>) =>
      request(app)
        .post("/policies")
        .set("Cookie", cookie)
        .send({
          clientId: client.id,
          carrierId: carrier.id,
          policyNumber,
          effectiveDate: "2026-01-01",
          expirationDate: "2027-01-01",
          vehicles: [{ make: "Chevrolet", model: "Corvette", garagingZip: "10001", ...vehicle }],
        })

    const modern = await create("TESTPOL-PRE81-A", { vin: "194675S", year: 2001, pre1981: true })
    expect(modern.status).toBe(400)

    const classic = await create("TESTPOL-PRE81-B", { vin: "194675s", year: 1967, pre1981: true })
    expect(classic.status).toBe(201)
    ctx.track("policy", classic.body.id)
    expect(classic.body.vehicles[0].vin).toBe("194675S")
  })
})

describe("PATCH /policies/:id change form", () => {
  it("logs the change and uploads a PDF attachment when a field actually changes", async () => {
    const user = await ctx.user("policies-changeform")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ status: "pending" })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(res.status).toBe(200)

    const logs = await request(app).get(`/policy-logs?policyId=${policy.id}`).set("Cookie", cookie)
    expect(logs.body).toHaveLength(1)
    expect(logs.body[0].body).toContain("Status: pending → active")

    const attachments = await request(app)
      .get(`/policy-attachments?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(attachments.body).toHaveLength(1)
    expect(attachments.body[0].mimeType).toBe("application/pdf")
    expect(attachments.body[0].fileName).toBe("Policy Change Form.pdf")
    expect(attachments.body[0].sourceType).toBe("policy_change")
    expect(attachments.body[0].sourceId).toBe(policy.id)
    expect(vi.mocked(putObject)).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^org/${await ctx.orgId()}/policies/${policy.id}/`)),
      expect.any(Buffer),
      "application/pdf"
    )
  })

  it("writes no log and no attachment when the request changes nothing effective", async () => {
    const user = await ctx.user("policies-changeform-noop")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ status: "active" })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(res.status).toBe(200)

    const logs = await request(app).get(`/policy-logs?policyId=${policy.id}`).set("Cookie", cookie)
    expect(logs.body).toHaveLength(0)

    const attachments = await request(app)
      .get(`/policy-attachments?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(attachments.body).toHaveLength(0)
    expect(putObject).not.toHaveBeenCalled()
  })

  it("still logs the change and returns 200 when R2 is unavailable, without creating an attachment", async () => {
    vi.mocked(putObject).mockRejectedValueOnce(new R2NotConfiguredError("not configured"))

    const user = await ctx.user("policies-changeform-nor2")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ status: "pending" })

    const res = await request(app)
      .patch(`/policies/${policy.id}`)
      .set("Cookie", cookie)
      .send({ status: "active" })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe("active")

    const logs = await request(app).get(`/policy-logs?policyId=${policy.id}`).set("Cookie", cookie)
    expect(logs.body).toHaveLength(1)

    const attachments = await request(app)
      .get(`/policy-attachments?policyId=${policy.id}`)
      .set("Cookie", cookie)
    expect(attachments.body).toHaveLength(0)
  })
})

describe("DELETE /policies/:id", () => {
  it("rejects staff with 403", async () => {
    const user = await ctx.user("policies-del-staff", "staff")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    expect((await request(app).delete(`/policies/${policy.id}`).set("Cookie", cookie)).status).toBe(
      403
    )
  })

  it("allows admins and cascades vehicles", async () => {
    const user = await ctx.user("policies-del-admin", "admin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const vehicle = await ctx.vehicle({ policyId: policy.id })

    expect((await request(app).delete(`/policies/${policy.id}`).set("Cookie", cookie)).status).toBe(
      204
    )

    const check = await request(app).get(`/vehicles/${vehicle.id}`).set("Cookie", cookie)
    expect(check.status).toBe(404)
  })
})

describe("GET /policies?q=", () => {
  it("finds a policy by partial policy number", async () => {
    const user = await ctx.user("policies-search")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy({ policyNumber: "UNIQ-SEARCHABLE-77" })

    const res = await request(app).get("/policies?q=SEARCHABLE-77").set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.some((p: { id: string }) => p.id === policy.id)).toBe(true)
  })

  it("returns 400 when q is too short", async () => {
    const user = await ctx.user("policies-search-short")
    const cookie = await ctx.cookie(user.id)

    expect((await request(app).get("/policies?q=a").set("Cookie", cookie)).status).toBe(400)
  })
})
