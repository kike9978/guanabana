import type { Account } from '../db/types'
import { isForeignCash, isHomeLiquid } from './fx'

/** Savings and investment accounts sit outside Disponible real. Foreign cash is liquid once converted. */
export function isLiquid(account: Pick<Account, 'type' | 'currency'>): boolean {
  return account.type !== 'savings'
}

export { isForeignCash, isHomeLiquid }
