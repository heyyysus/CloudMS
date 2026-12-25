import { describe, expect, it } from 'vitest'
import { checkVin } from './vin'

const standard = '1HGCM82633A004352'

describe('checkVin', () => {
  it('accepts a standard VIN in any case, ticked or not', () => {
    expect(checkVin({ vin: ` ${standard.toLowerCase()} `, year: 2020, pre1981: false })).toBeNull()
    expect(checkVin({ vin: standard, year: 1967, pre1981: true })).toBeNull()
  })

  it('rejects a short or I/O/Q VIN when the box is unticked', () => {
    expect(checkVin({ vin: '194675S', year: 1967, pre1981: false })).toEqual({
      field: 'vin',
      message: 'A VIN is 17 characters',
    })
    expect(checkVin({ vin: '1HGCM82633A00435O', year: 2020, pre1981: false })).toEqual({
      field: 'vin',
      message: 'Invalid VIN',
    })
  })

  it('accepts 1-17 letters and digits when the box is ticked', () => {
    expect(checkVin({ vin: '194675sioq', year: 1980, pre1981: true })).toBeNull()
    for (const vin of ['', '19467-5S']) {
      expect(checkVin({ vin, year: 1967, pre1981: true }), vin).toEqual({
        field: 'vin',
        message: 'A pre-1981 VIN is 1 to 17 letters and digits',
      })
    }
  })

  it('puts the error on the box when it is ticked for 1981 or later', () => {
    expect(checkVin({ vin: '194675S', year: 1981, pre1981: true })?.field).toBe('pre1981')
    expect(checkVin({ vin: standard, year: 2020, pre1981: true })?.field).toBe('pre1981')
  })

  it('leaves a VIN already on the policy alone', () => {
    const stored = { vin: 'Short1', year: 2015 }
    expect(checkVin({ vin: 'SHORT1', year: 2016, pre1981: false }, stored)).toBeNull()
    expect(checkVin({ vin: '', year: 2015, pre1981: false }, { vin: '', year: 2015 })).toBeNull()
    expect(checkVin({ vin: 'SHORT2', year: 2015, pre1981: false }, stored)?.field).toBe('vin')
  })

  it('checks a stored VIN again when its year leaves the pre-1981 range', () => {
    const stored = { vin: '194675S', year: 1967 }
    expect(checkVin({ vin: '194675S', year: 1975, pre1981: false }, stored)).toBeNull()
    expect(checkVin({ vin: '194675S', year: 1990, pre1981: false }, stored)?.field).toBe('vin')
  })

  it('does not treat an unfinished year as leaving the pre-1981 range', () => {
    expect(
      checkVin({ vin: '194675S', year: NaN, pre1981: false }, { vin: '194675S', year: 1967 })
    ).toBeNull()
  })
})
