import { describe, expect, test } from 'bun:test'
import { dateToIso, dayInMonth, daysBetween, isoToDate, nextDateForDay } from './dates'

describe('dates', () => {
  test('iso round trip keeps the calendar day', () => {
    for (const iso of ['2026-01-01', '2026-03-08', '2026-11-01', '2026-12-31', '2028-02-29']) {
      expect(dateToIso(isoToDate(iso))).toBe(iso)
    }
  })

  test('dayInMonth clamps to the last day', () => {
    expect(dateToIso(dayInMonth(2026, 1, 31))).toBe('2026-02-28')
    expect(dateToIso(dayInMonth(2028, 1, 31))).toBe('2028-02-29')
    expect(dateToIso(dayInMonth(2026, 3, 31))).toBe('2026-04-30')
  })

  test('nextDateForDay stays in this month when the day is today or later', () => {
    expect(dateToIso(nextDateForDay(15, isoToDate('2026-05-15')))).toBe('2026-05-15')
    expect(dateToIso(nextDateForDay(15, isoToDate('2026-05-16')))).toBe('2026-06-15')
    expect(dateToIso(nextDateForDay(31, isoToDate('2026-02-10')))).toBe('2026-02-28')
    expect(dateToIso(nextDateForDay(1, isoToDate('2026-12-20')))).toBe('2027-01-01')
  })

  test('daysBetween counts calendar days, ignoring time of day', () => {
    expect(daysBetween(new Date(2026, 0, 1, 23, 59), new Date(2026, 0, 2, 0, 1))).toBe(1)
    expect(daysBetween(isoToDate('2026-01-01'), isoToDate('2027-01-01'))).toBe(365)
    expect(daysBetween(isoToDate('2026-03-01'), isoToDate('2026-02-01'))).toBe(-28)
  })
})
