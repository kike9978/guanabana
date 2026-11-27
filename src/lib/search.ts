import { toPesos } from './money'

/** Lowercase, no accents, single spaces: “Café  Tacuba” and “cafe tacuba” match. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * True when every word of the query appears in the row's text. An amount matches as typed: “450”, “450.50” or
 * “1,200” find 450.00, 450.50 and 1,200.00 MXN.
 */
export function matchesSearch(query: string, texts: (string | null | undefined)[], amount: number): boolean {
  const words = normalizeSearch(query).split(' ').filter(Boolean)
  if (words.length === 0) return true
  const pesos = Math.abs(toPesos(amount))
  const haystack = normalizeSearch([...texts.filter(Boolean), pesos.toFixed(2), String(pesos), pesos.toLocaleString('en-US')].join(' '))
  return words.every((word) => haystack.includes(word))
}
