import { describe, expect, test } from 'bun:test'
import { roundMoney, sumMoney, toCents, toPesos } from './money'

describe('roundMoney', () => {
  test('rounds computed centavos half away from zero', () => {
    expect(roundMoney(100.5)).toBe(101)
    expect(roundMoney(100.49999999999999)).toBe(101)
    expect(roundMoney(100.4)).toBe(100)
    expect(roundMoney(-100.5)).toBe(-101)
  })

  test('never returns -0', () => {
    expect(Object.is(roundMoney(-0.1), 0)).toBe(true)
  })
})

describe('centavos', () => {
  test('pesos convert exactly', () => {
    expect(toCents(1.005)).toBe(101)
    expect(toCents(0.29)).toBe(29)
    expect(toCents(1_234_567.89)).toBe(123_456_789)
    expect(toCents(-82)).toBe(-8200)
    expect(toPesos(123_450)).toBe(1234.5)
  })

  test('sums are exact', () => {
    expect(sumMoney([10, 20, 30])).toBe(60)
    expect(sumMoney(Array.from({ length: 1000 }, () => 1))).toBe(1000)
  })
})
