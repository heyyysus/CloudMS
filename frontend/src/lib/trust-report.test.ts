import { describe, expect, it } from 'vitest'
import {
  formatBucketLabel,
  formatBucketTick,
  parseTrustEntriesView,
  parseTrustReportRange,
} from './trust-report'

describe('parseTrustReportRange', () => {
  it('keeps a known range', () => {
    expect(parseTrustReportRange('all-time')).toBe('all-time')
  })

  it('falls back to this month when the range is missing or unknown', () => {
    expect(parseTrustReportRange(null)).toBe('this-month')
    expect(parseTrustReportRange('last-decade')).toBe('this-month')
  })
})

describe('parseTrustEntriesView', () => {
  it('reads every filter and the page', () => {
    const params = new URLSearchParams(
      'entryType=carrier_sweep&itemType=endorsement_sweep&carrierId=abc&page=3'
    )
    expect(parseTrustEntriesView(params)).toEqual({
      entryType: 'carrier_sweep',
      itemType: 'endorsement_sweep',
      carrierId: 'abc',
      page: 3,
    })
  })

  it('drops unknown filters', () => {
    expect(parseTrustEntriesView(new URLSearchParams('entryType=x&itemType=y&carrierId='))).toEqual({
      page: 1,
    })
  })

  it.each(['0', '-2', '1.5', 'abc', ''])('reads page=%s as the first page', (page) => {
    expect(parseTrustEntriesView(new URLSearchParams({ page })).page).toBe(1)
  })
})

describe('bucket formatting', () => {
  it('names the calendar date the server sent', () => {
    expect(formatBucketTick('2026-03-01', 'day')).toBe('Mar 1')
    expect(formatBucketLabel('2026-03-01', 'day')).toBe('Mar 1, 2026')
  })

  it('marks a week by the date it starts on', () => {
    expect(formatBucketTick('2026-11-30', 'week')).toBe('Nov 30')
    expect(formatBucketLabel('2026-11-30', 'week')).toBe('Week of Nov 30, 2026')
  })

  it('names a month without a day', () => {
    expect(formatBucketTick('2026-01-01', 'month')).toBe('Jan 26')
    expect(formatBucketLabel('2026-01-01', 'month')).toBe('January 2026')
  })
})
