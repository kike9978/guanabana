import { describe, expect, test } from 'bun:test'
import { moneyInput, parseAmount, parseDay, parseMoney } from './parseAmount'

describe('parseAmount', () => {
  test('reads plain and es-MX formatted amounts', () => {
    expect(parseAmount('1234')).toBe(1234)
    expect(parseAmount('1234.5')).toBe(1234.5)
    expect(parseAmount('1,234.50')).toBe(1234.5)
    expect(parseAmount('$ 12,345,678.90 MXN')).toBe(12345678.9)
    expect(parseAmount(' 99.99 ')).toBe(99.99)
    expect(parseAmount('-50')).toBe(-50)
  })

  test('refuses a comma that is not a thousands separator', () => {
    // "12,50" is a decimal comma; dropping it would silently read 1250.
    expect(parseAmount('12,50')).toBeNull()
    expect(parseAmount('1,23,456')).toBeNull()
    expect(parseAmount('1234,567')).toBeNull()
  })

  test('refuses more than two decimals and non-numbers', () => {
    expect(parseAmount('1.234')).toBeNull()
    expect(parseAmount('1.2.3')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('.')).toBeNull()
  })
})

describe('parseDay', () => {
  test('accepts 1–31 only', () => {
    expect(parseDay('1')).toBe(1)
    expect(parseDay('31')).toBe(31)
    expect(parseDay('0')).toBeNull()
    expect(parseDay('32')).toBeNull()
    expect(parseDay('1.5')).toBeNull()
  })
})

describe('parseMoney and moneyInput', () => {
  test('typed pesos become centavos', () => {
    expect(parseMoney('1,234.50')).toBe(123450)
    expect(parseMoney('0.29')).toBe(29)
    expect(parseMoney('12,50')).toBeNull()
  })

  test('an amount field starts with text that parses back to the same centavos', () => {
    for (const cents of [0, 5, 120000, 123450, 123456, -8200]) expect(parseMoney(moneyInput(cents))).toBe(cents)
    expect(moneyInput(120000)).toBe('1200')
    expect(moneyInput(123450)).toBe('1234.50')
  })
})
