import { describe, expect, it } from 'vitest'
import { formatBucketLabel, formatBucketTick, parseTrustReportRange } from './trust-report'

describe('parseTrustReportRange', () => {
  it('keeps a known range', () => {
    expect(parseTrustReportRange('all-time')).toBe('all-time')
  })

  it('falls back to this month when the range is missing or unknown', () => {
    expect(parseTrustReportRange(null)).toBe('this-month')
    expect(parseTrustReportRange('last-decade')).toBe('this-month')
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
