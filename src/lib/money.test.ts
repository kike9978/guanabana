import { describe, expect, test } from 'bun:test'
import { roundMoney, sumMoney } from './money'

describe('roundMoney', () => {
  test('rounds decimal halves the way they were typed', () => {
    expect(roundMoney(1.005)).toBe(1.01)
    expect(roundMoney(1.015)).toBe(1.02)
    expect(roundMoney(8.345)).toBe(8.35)
    expect(roundMoney(0.1 + 0.2)).toBe(0.3)
  })

  test('is symmetric around zero and never returns -0', () => {
    expect(roundMoney(-1.005)).toBe(-1.01)
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true)
  })

  test('keeps large balances exact', () => {
    expect(roundMoney(1_234_567.891)).toBe(1_234_567.89)
  })
})

describe('sumMoney', () => {
  test('adds in centavos', () => {
    expect(sumMoney([0.1, 0.2, 0.3])).toBe(0.6)
    expect(sumMoney(Array.from({ length: 1000 }, () => 0.01))).toBe(10)
    expect(sumMoney([100.1, -0.1])).toBe(100)
  })
})
