import type { Tone } from '../../components/hud'
import type { IncomeSlot, PlanItem } from '../../db/types'
import type { MoneyData } from '../../db/useMoneyData'
import { isoToDate } from '../../lib/dates'
import { formatAmount, formatDate, formatMoney } from '../../lib/format'
import { priceMin, type ItemResult, type PlanResult } from '../../lib/plan'

export const money = (value: number) => formatMoney(value, 'MXN')
// Slider steps, in centavos.
export const INCOME_STEP = 50_000
export const EXTRA_STEP = 25_000
export const DAILY_STEP = 1_000
export const MSI_NONE = 1
export const NEW_ITEM = 'new'
export const TIGHT_SHARE = 0.1

export const SLOT_OPTIONS: { value: IncomeSlot; label: string }[] = [
  { value: 'first', label: '1er ingreso' },
  { value: 'second', label: '2º ingreso' },
  { value: 'both', label: 'Ambos' },
]
export const SLOT_LABEL: Record<IncomeSlot, string> = { first: 'Con el 1er ingreso', second: 'Con el 2º ingreso', both: 'Con cada ingreso' }

export function planTone(result: PlanResult): Tone {
  if (result.lowest.available < 0) return 'shortfall'
  const start = result.points[0]?.base ?? 0
  if (start > 0 && result.lowest.available < start * TIGHT_SHARE) return 'tight'
  return 'safe'
}

export function bucketName(data: MoneyData, id: string): string {
  return data.buckets.find((b) => b.uuid === id)?.name ?? 'Apartado'
}

export function fundingLine(data: MoneyData, item: PlanItem): string {
  const parts: string[] = []
  const card = item.payment_method === 'credit_card' ? data.cards.find((c) => c.uuid === item.card_id) : undefined
  if (card) parts.push(`Tarjeta ${card.name}${(item.msi_months ?? 0) > 1 ? ` · ${item.msi_months} MSI` : ''}`)
  for (const draw of item.bucket_draws) if (draw.amount > 0) parts.push(`${money(draw.amount)} de ${bucketName(data, draw.bucket_id)}`)
  return parts.join(' · ')
}

/** "25,000.00 MXN", or "20,000.00–25,000.00 MXN" for a price range. */
export function amountLine(item: PlanItem): string {
  const min = priceMin(item)
  return min === null ? money(item.amount) : `${formatAmount(min)}–${money(item.amount)}`
}

export function whenLine(item: PlanItem, result: ItemResult | undefined): string {
  if (item.target_date && item.target_date_end && item.target_date_end > item.target_date) {
    return `${formatDate(isoToDate(item.target_date))} – ${formatDate(isoToDate(item.target_date_end))}`
  }
  if (item.target_date) return formatDate(isoToDate(item.target_date))
  if (result?.date) return `Lo antes posible → ${formatDate(result.date)}`
  return 'Lo antes posible'
}
