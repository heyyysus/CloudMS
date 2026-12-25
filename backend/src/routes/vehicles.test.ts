import request from "supertest"
import { afterEach, describe, expect, it } from "vitest"
import app from "../app"
import { MISSING_ROW_ID, TestContext } from "./testHelpers"

const ctx = new TestContext()
afterEach(() => ctx.cleanup())

describe("GET /vehicles", () => {
  it("returns 401 without a cookie", async () => {
    expect((await request(app).get("/vehicles")).status).toBe(401)
  })

  it("lists all vehicles when no policyId is given", async () => {
    const user = await ctx.user("vehicles-list")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle()

    const res = await request(app).get("/vehicles").set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.some((v: { id: string }) => v.id === vehicle.id)).toBe(true)
  })

  it("filters by policyId", async () => {
    const user = await ctx.user("vehicles-filter")
    const cookie = await ctx.cookie(user.id)
    const policyA = await ctx.policy()
    const policyB = await ctx.policy()
    const vehicleA = await ctx.vehicle({ policyId: policyA.id })
    await ctx.vehicle({ policyId: policyB.id })

    const res = await request(app).get(`/vehicles?policyId=${policyA.id}`).set("Cookie", cookie)
    expect(res.status).toBe(200)
    expect(res.body.map((v: { id: string }) => v.id)).toEqual([vehicleA.id])
  })

  it("returns 400 for a non-numeric policyId", async () => {
    const user = await ctx.user("vehicles-badpolicyid")
    const cookie = await ctx.cookie(user.id)

    expect((await request(app).get("/vehicles?policyId=abc").set("Cookie", cookie)).status).toBe(
      400
    )
  })

  it("does not see a vehicle from another org", async () => {
    const user = await ctx.user("vehicles-wrongorg")
    const cookie = await ctx.cookie(user.id)
    const other = await ctx.org()
    const vehicle = await ctx.vehicle({ orgId: other.id })

    const list = await request(app).get("/vehicles").set("Cookie", cookie)
    expect(list.body.some((v: { id: string }) => v.id === vehicle.id)).toBe(false)
    expect((await request(app).get(`/vehicles/${vehicle.id}`).set("Cookie", cookie)).status).toBe(
      404
    )
    expect(
      (
        await request(app)
          .patch(`/vehicles/${vehicle.id}`)
          .set("Cookie", cookie)
          .send({ make: "X" })
      ).status
    ).toBe(404)
    expect(
      (await request(app).delete(`/vehicles/${vehicle.id}`).set("Cookie", cookie)).status
    ).toBe(404)
  })
})

describe("POST /vehicles", () => {
  it("creates a vehicle", async () => {
    const user = await ctx.user("vehicles-create")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    const res = await request(app).post("/vehicles").set("Cookie", cookie).send({
      policyId: policy.id,
      vin: "TESTVN00000000001",
      make: "Honda",
      model: "Accord",
      year: 2021,
      garagingZip: "90210",
    })
    expect(res.status).toBe(201)
    ctx.track("vehicle", res.body.id)
  })

  it("returns 409 for a duplicate VIN on the same policy", async () => {
    const user = await ctx.user("vehicles-dupvin")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle()

    const res = await request(app).post("/vehicles").set("Cookie", cookie).send({
      policyId: vehicle.policyId,
      vin: vehicle.vin,
      make: "Honda",
      model: "Civic",
      year: 2020,
      garagingZip: "12345",
    })
    expect(res.status).toBe(409)
  })

  it("allows the same VIN on a different policy", async () => {
    const user = await ctx.user("vehicles-dupvin-otherpolicy")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle()
    const policy = await ctx.policy()

    const res = await request(app).post("/vehicles").set("Cookie", cookie).send({
      policyId: policy.id,
      vin: vehicle.vin,
      make: "Honda",
      model: "Civic",
      year: 2020,
      garagingZip: "12345",
    })
    expect(res.status).toBe(201)
    ctx.track("vehicle", res.body.id)
  })
})

describe("POST /vehicles VIN rules", () => {
  it("rejects a VIN that is not 17 characters or carries I, O or Q", async () => {
    const user = await ctx.user("vehicles-badvin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    for (const vin of ["ABC", "TESTVN000000000IO", "TESTVN0000000000001"]) {
      const res = await request(app).post("/vehicles").set("Cookie", cookie).send({
        policyId: policy.id,
        vin,
        make: "Honda",
        model: "Accord",
        year: 2021,
        garagingZip: "90210",
      })
      expect(res.status, vin).toBe(400)
    }
  })

  it("stores a lower-case VIN upper-cased", async () => {
    const user = await ctx.user("vehicles-lowervin")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()

    const res = await request(app).post("/vehicles").set("Cookie", cookie).send({
      policyId: policy.id,
      vin: "testvn00000000002",
      make: "Honda",
      model: "Accord",
      year: 2021,
      garagingZip: "90210",
    })
    expect(res.status).toBe(201)
    ctx.track("vehicle", res.body.id)
    expect(res.body.vin).toBe("TESTVN00000000002")
  })
})

describe("PATCH /vehicles/:id", () => {
  it("updates a vehicle", async () => {
    const user = await ctx.user("vehicles-update")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle({ make: "Honda" })

    const res = await request(app)
      .patch(`/vehicles/${vehicle.id}`)
      .set("Cookie", cookie)
      .send({ make: "Toyota" })
    expect(res.status).toBe(200)
    expect(res.body.make).toBe("Toyota")
  })

  it("rejects a PATCH repointing policyId at another org's policy", async () => {
    const user = await ctx.user("vehicles-crossorg")
    const cookie = await ctx.cookie(user.id)
    const mine = await ctx.vehicle()
    const other = await ctx.org()
    const theirPolicy = await ctx.policy({ orgId: other.id })

    const res = await request(app)
      .patch(`/vehicles/${mine.id}`)
      .set("Cookie", cookie)
      .send({ policyId: theirPolicy.id })
    expect(res.status).toBe(409)

    const after = await request(app).get(`/vehicles/${mine.id}`).set("Cookie", cookie)
    expect(after.body.policyId).toBe(mine.policyId)
  })
})

describe("pre-1981 vehicles", () => {
  const classic = { make: "Chevrolet", model: "Corvette", year: 1967, garagingZip: "90210" }

  it("POST accepts a short VIN only with pre1981 and a model year before 1981", async () => {
    const user = await ctx.user("vehicles-pre1981")
    const cookie = await ctx.cookie(user.id)
    const policy = await ctx.policy()
    const post = (body: Record<string, unknown>) =>
      request(app)
        .post("/vehicles")
        .set("Cookie", cookie)
        .send({ policyId: policy.id, ...classic, ...body })

    expect((await post({ vin: "194675S123456" })).status).toBe(400)

    const modern = await post({ vin: "194675S123456", year: 1981, pre1981: true })
    expect(modern.status).toBe(400)
    expect(modern.body.error).toBe(
      "Only a vehicle with a model year before 1981 can be marked pre-1981"
    )

    for (const vin of ["", "19467-5S", "194675S12345678901"]) {
      expect((await post({ vin, pre1981: true })).status, vin).toBe(400)
    }

    // I, O and Q were legal before the 17-character standard.
    const res = await post({ vin: " 194675sioq ", pre1981: true })
    expect(res.status).toBe(201)
    ctx.track("vehicle", res.body.id)
    expect(res.body.vin).toBe("194675SIOQ")
    expect(res.body).not.toHaveProperty("pre1981")
  })

  it("PATCH applies the pre-1981 rule against the stored model year", async () => {
    const user = await ctx.user("vehicles-pre1981-patch")
    const cookie = await ctx.cookie(user.id)
    const old = await ctx.vehicle({ year: 1967 })
    const modern = await ctx.vehicle({ year: 2020 })
    const patch = (id: string, body: Record<string, unknown>) =>
      request(app).patch(`/vehicles/${id}`).set("Cookie", cookie).send(body)

    expect((await patch(old.id, { vin: "194675S" })).status).toBe(400)
    expect((await patch(modern.id, { vin: "194675S", pre1981: true })).status).toBe(400)

    const res = await patch(old.id, { vin: "194675s", pre1981: true })
    expect(res.status).toBe(200)
    expect(res.body.vin).toBe("194675S")

    // The relaxed VIN was accepted on the strength of the year.
    expect((await patch(old.id, { year: 1990 })).status).toBe(400)
    expect((await patch(old.id, { year: 1975 })).status).toBe(200)
  })
  // Each PATCH alone is valid against the stored row; together they leave a
  // short VIN on a 1990 vehicle.
  it("PATCH never pairs a pre-1981 VIN with a later year under concurrency", async () => {
    const user = await ctx.user("vehicles-pre1981-race")
    const cookie = await ctx.cookie(user.id)

    for (let round = 0; round < 5; round++) {
      const vehicle = await ctx.vehicle({ year: 1967 })
      const responses = await Promise.all([
        request(app)
          .patch(`/vehicles/${vehicle.id}`)
          .set("Cookie", cookie)
          .send({ vin: "194675S", pre1981: true }),
        request(app).patch(`/vehicles/${vehicle.id}`).set("Cookie", cookie).send({ year: 1990 }),
      ])
      expect(responses.map((res) => res.status).sort(), `round ${round}`).toEqual([200, 400])
    }
  })
})

describe("PATCH /vehicles/:id with a stored VIN the rules would reject", () => {
  it("checks the VIN only when the request changes it", async () => {
    const user = await ctx.user("vehicles-legacy-vin")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle({ vin: "Short1", year: 2015 })
    const patch = (body: Record<string, unknown>) =>
      request(app).patch(`/vehicles/${vehicle.id}`).set("Cookie", cookie).send(body)

    expect((await patch({ make: "Toyota", year: 2016 })).status).toBe(200)

    const resent = await patch({ vin: "SHORT1", model: "Corolla" })
    expect(resent.status).toBe(200)
    expect(resent.body.vin).toBe("Short1")

    const changed = await patch({ vin: "SHORT2" })
    expect(changed.status).toBe(400)
    expect(changed.body.error).toBe("A VIN is 17 characters")

    const fixed = await patch({ vin: "testvn00000000003" })
    expect(fixed.status).toBe(200)
    expect(fixed.body.vin).toBe("TESTVN00000000003")
  })
})

describe("DELETE /vehicles/:id", () => {
  it("allows staff (no admin restriction)", async () => {
    const user = await ctx.user("vehicles-del-staff", "staff")
    const cookie = await ctx.cookie(user.id)
    const vehicle = await ctx.vehicle()

    expect(
      (await request(app).delete(`/vehicles/${vehicle.id}`).set("Cookie", cookie)).status
    ).toBe(204)
  })

  it("returns 404 for an unknown id", async () => {
    const user = await ctx.user("vehicles-del-404")
    const cookie = await ctx.cookie(user.id)

    expect(
      (await request(app).delete(`/vehicles/${MISSING_ROW_ID}`).set("Cookie", cookie)).status
    ).toBe(404)
  })
})
