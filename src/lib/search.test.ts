import { describe, expect, test } from 'bun:test'
import { matchesSearch } from './search'

describe('matchesSearch', () => {
  test('matches words in any order, without accents or case', () => {
    expect(matchesSearch('cafe tacuba', ['Restaurantes', 'Café Tacuba'], 45000)).toBe(true)
    expect(matchesSearch('tacuba super', ['Restaurantes', 'Café Tacuba'], 45000)).toBe(false)
  })

  test('matches an amount typed as pesos', () => {
    expect(matchesSearch('450', ['Comida'], 45000)).toBe(true)
    expect(matchesSearch('1,200', ['Renta'], 120000)).toBe(true)
    expect(matchesSearch('450.50', ['Comida'], -45050)).toBe(true)
  })

  test('an empty query matches everything', () => {
    expect(matchesSearch('  ', [], 0)).toBe(true)
  })
})
