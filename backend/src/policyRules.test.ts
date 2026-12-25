import { describe, expect, it } from "vitest"
import { PRE_1981_YEAR_ERROR, policyDateOrderError, resolveVin } from "./policyRules"

describe("policyDateOrderError", () => {
  it("requires the expiration to be after the effective date", () => {
    expect(policyDateOrderError("2026-01-01", "2026-01-02")).toBeNull()
    expect(policyDateOrderError("2026-01-01", "2026-01-01")).not.toBeNull()
    expect(policyDateOrderError("2026-01-02", "2026-01-01")).not.toBeNull()
  })
})

describe("resolveVin", () => {
  const standard = "1HGCM82633A004352"

  it("accepts a standard VIN upcased and trimmed, whatever the year", () => {
    expect(resolveVin({ vin: ` ${standard.toLowerCase()} `, year: 2020 })).toEqual({
      vin: standard,
    })
    expect(resolveVin({ vin: standard, year: 1967, pre1981: true })).toEqual({ vin: standard })
  })

  it("rejects a short, long or I/O/Q VIN without the flag", () => {
    expect(resolveVin({ vin: "ABC", year: 1967 })).toEqual({ error: "A VIN is 17 characters" })
    expect(resolveVin({ vin: `${standard}1`, year: 2020 })).toEqual({
      error: "A VIN is 17 characters",
    })
    expect(resolveVin({ vin: "1HGCM82633A00435O", year: 2020 })).toEqual({ error: "Invalid VIN" })
  })

  it("relaxes to 1-17 letters and digits when pre1981 is set", () => {
    expect(resolveVin({ vin: "194675sioq", year: 1980, pre1981: true })).toEqual({
      vin: "194675SIOQ",
    })
    for (const vin of ["", "19467-5S", "1946 75S"]) {
      expect(resolveVin({ vin, year: 1967, pre1981: true }), vin).toEqual({
        error: "A pre-1981 VIN is 1 to 17 letters and digits",
      })
    }
  })

  it("refuses pre1981 on a model year of 1981 or later, even for a standard VIN", () => {
    expect(resolveVin({ vin: "194675S", year: 1981, pre1981: true })).toEqual({
      error: PRE_1981_YEAR_ERROR,
    })
    expect(resolveVin({ vin: standard, year: 2020, pre1981: true })).toEqual({
      error: PRE_1981_YEAR_ERROR,
    })
  })

  it("keeps an unchanged stored VIN verbatim, ignoring case and spacing", () => {
    const stored = { vin: "Short1", year: 2015 }
    expect(resolveVin({ vin: " SHORT1 ", year: 2016 }, stored)).toEqual({ vin: "Short1" })
    expect(resolveVin({ vin: "", year: 2015 }, { vin: "", year: 2015 })).toEqual({ vin: "" })
    expect(resolveVin({ vin: "SHORT2", year: 2015 }, stored)).toEqual({
      error: "A VIN is 17 characters",
    })
  })

  it("upcases an unchanged stored VIN that is valid", () => {
    expect(
      resolveVin({ vin: standard, year: 2015 }, { vin: standard.toLowerCase(), year: 2015 })
    ).toEqual({ vin: standard })
  })

  it("stops exempting a stored VIN when the year leaves the pre-1981 range", () => {
    const stored = { vin: "194675S", year: 1967 }
    expect(resolveVin({ vin: "194675S", year: 1975 }, stored)).toEqual({ vin: "194675S" })
    expect(resolveVin({ vin: "194675S", year: 1990 }, stored)).toEqual({
      error: "A VIN is 17 characters",
    })
  })
})
