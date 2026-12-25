// Rules a policy and its vehicles must satisfy, shared by the request schemas
// (create paths, where the request is the whole story) and the repositories
// (update paths, where the answer depends on the stored row and so has to be
// decided under that row's lock).

// A policy expiring on or before its effective date has no term.
export function policyDateOrderError(effectiveDate: string, expirationDate: string): string | null {
  return expirationDate <= effectiveDate ? "Expiration date must be after the effective date" : null
}

// VINs were only standardised to 17 characters from model year 1981.
export const VIN_STANDARD_YEAR = 1981

// The standard excludes I, O and Q so they can't be misread as 1 and 0.
const STANDARD_VIN = /^[A-HJ-NPR-Z0-9]+$/
const PRE_1981_VIN = /^[A-Z0-9]{1,17}$/

export const PRE_1981_YEAR_ERROR =
  "Only a vehicle with a model year before 1981 can be marked pre-1981"

export function normalizeVin(vin: string): string {
  return vin.trim().toUpperCase()
}

export interface VinInput {
  vin: string
  year: number
  // Set by the caller ("This is a pre-1981 vehicle"); never stored.
  pre1981?: boolean
}

// The vehicle row the request is writing over, when there is one.
export interface StoredVin {
  vin: string
  year: number
}

export type VinResult = { vin: string } | { error: string }

// Decides the VIN to store for a vehicle write, or why it is refused.
//
// - A 17-character VIN without I/O/Q is always accepted, upcased.
// - `pre1981` relaxes that to 1-17 letters and digits, but only for a model
//   year before 1981, so the flag can't wave a modern vehicle through.
// - Anything else is accepted only when it is the VIN already stored on the
//   row (ignoring case and surrounding space): rows written before these rules
//   existed must stay editable, so an unchanged VIN is kept verbatim. That
//   stops applying once the year moves from before 1981 to 1981 or later - a
//   relaxed VIN was accepted on the strength of the year it is now leaving.
export function resolveVin(input: VinInput, stored?: StoredVin): VinResult {
  const vin = normalizeVin(input.vin)
  if (input.pre1981 && input.year >= VIN_STANDARD_YEAR) return { error: PRE_1981_YEAR_ERROR }

  const isStandard = vin.length === 17 && STANDARD_VIN.test(vin)
  if (isStandard || (input.pre1981 && PRE_1981_VIN.test(vin))) return { vin }

  const leavesPre1981 =
    stored !== undefined && stored.year < VIN_STANDARD_YEAR && input.year >= VIN_STANDARD_YEAR
  if (stored !== undefined && normalizeVin(stored.vin) === vin && !leavesPre1981) {
    return { vin: stored.vin }
  }

  if (input.pre1981) return { error: "A pre-1981 VIN is 1 to 17 letters and digits" }
  return { error: vin.length === 17 ? "Invalid VIN" : "A VIN is 17 characters" }
}
