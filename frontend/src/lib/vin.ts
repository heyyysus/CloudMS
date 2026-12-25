// The form-side copy of the server's VIN rule (backend/src/policyRules.ts),
// so a vehicle the API would refuse is caught on the field instead of coming
// back as a toast. Keep the two in step.

// VINs were only standardised to 17 characters from model year 1981.
export const VIN_STANDARD_YEAR = 1981

// The standard excludes I, O and Q so they can't be misread as 1 and 0.
const STANDARD_VIN = /^[A-HJ-NPR-Z0-9]+$/
const PRE_1981_VIN = /^[A-Z0-9]{1,17}$/

export function normalizeVin(vin: string): string {
  return vin.trim().toUpperCase()
}

export interface VinInput {
  vin: string
  // NaN while the year field doesn't hold a year yet.
  year: number
  // The "This is a pre-1981 vehicle" checkbox.
  pre1981: boolean
}

// The vehicle already saved on the policy with this VIN, when there is one.
export interface StoredVin {
  vin: string
  year: number
}

export interface VinIssue {
  field: 'vin' | 'pre1981'
  message: string
}

// null when the vehicle's VIN is acceptable:
// - a 17-character VIN without I/O/Q always is;
// - with the box ticked, so is 1-17 letters and digits, but the box itself is
//   refused on a model year of 1981 or later;
// - a VIN the policy already has is left alone even if it breaks the rule, so
//   older records stay editable - unless its year is moving from before 1981
//   to 1981 or later, which withdraws what let a short VIN in.
export function checkVin(input: VinInput, stored?: StoredVin): VinIssue | null {
  const vin = normalizeVin(input.vin)
  if (input.pre1981 && input.year >= VIN_STANDARD_YEAR) {
    return {
      field: 'pre1981',
      message: 'Only a vehicle with a model year before 1981 can be marked pre-1981',
    }
  }

  const isStandard = vin.length === 17 && STANDARD_VIN.test(vin)
  if (isStandard || (input.pre1981 && PRE_1981_VIN.test(vin))) return null

  const leavesPre1981 =
    stored !== undefined && stored.year < VIN_STANDARD_YEAR && input.year >= VIN_STANDARD_YEAR
  if (stored !== undefined && normalizeVin(stored.vin) === vin && !leavesPre1981) return null

  if (input.pre1981) return { field: 'vin', message: 'A pre-1981 VIN is 1 to 17 letters and digits' }
  return { field: 'vin', message: vin.length === 17 ? 'Invalid VIN' : 'A VIN is 17 characters' }
}
