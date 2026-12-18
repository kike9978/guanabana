import { DISBURSEMENT_KEY, UNCATEGORIZED_KEY } from '../lib/categories'
import { ensurePersistence } from './backup'
import { complete, count, newRecord, notifyChange, openDb, settle } from './db'
import { runDataMigrations, SETTINGS_ID } from './migrations'
import { migrateScenarios } from './plan'
import type { BucketRule, Category, CategoryKind, SavingsBucket, Settings } from './types'
import { todayIso } from '../lib/dates'

export { UNCATEGORIZED_KEY }

const CATEGORY_SEEDS: Array<[key: string, name: string, kind: CategoryKind]> = [
  ['groceries', 'Supermercado', 'expense'],
  ['food', 'Comida', 'expense'],
  ['restaurants', 'Restaurantes', 'expense'],
  ['transport', 'Transporte', 'expense'],
  ['rent', 'Renta', 'expense'],
  ['utilities', 'Servicios', 'expense'],
  ['health', 'Salud', 'expense'],
  ['entertainment', 'Entretenimiento', 'expense'],
  ['personal', 'Personal', 'expense'],
  ['loan_payment', 'Pago de préstamo', 'expense'],
  [DISBURSEMENT_KEY, 'Préstamo otorgado', 'expense'],
  [UNCATEGORIZED_KEY, 'Sin categoría', 'expense'],
  ['contract_income', 'Ingreso principal', 'income'],
  ['other_income', 'Otros ingresos', 'income'],
  ['loan_repayment', 'Cobro de préstamo', 'income'],
]

const RENAMED_SEEDS: Array<[key: string, previous: string]> = [['contract_income', 'Ingreso por contrato']]

const BUCKET_SEEDS: Array<[rule: BucketRule, name: string]> = [
  ['emergency', 'Emergencia'],
  ['retirement', 'Retiro'],
  ['travel', 'Viajes'],
]

/**
 * Adds missing default categories, buckets, and settings in one transaction. IndexedDB runs overlapping read-write
 * transactions one at a time, so two tabs opening together can't both see "missing" and seed twice.
 */
export async function seedDefaults(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['categories', 'savings_buckets', 'settings'], 'readwrite')
  const done = complete(tx)
  const categoryStore = tx.objectStore('categories')
  const bucketStore = tx.objectStore('savings_buckets')
  const settingsStore = tx.objectStore('settings')
  const [categories, buckets, settingsCount] = await Promise.all([
    settle(categoryStore.getAll()) as Promise<Category[]>,
    settle(bucketStore.getAll()) as Promise<SavingsBucket[]>,
    settle(settingsStore.count()),
  ])

  const existing = new Set(categories.map((category) => category.key))
  for (const [key, name, kind] of CATEGORY_SEEDS.filter(([key]) => !existing.has(key))) {
    categoryStore.put(newRecord<Category>({ key, name, kind }))
  }
  for (const category of categories) {
    const previous = RENAMED_SEEDS.find(([key, name]) => key === category.key && name === category.name)
    const next = previous && CATEGORY_SEEDS.find(([key]) => key === previous[0])
    if (next) categoryStore.put({ ...category, name: next[1], updated_at: new Date().toISOString() })
  }

  const rules = new Set<string>(buckets.map((bucket) => bucket.rule_type))
  for (const [rule_type, name] of BUCKET_SEEDS.filter(([rule]) => !rules.has(rule))) {
    bucketStore.put(newRecord<SavingsBucket>({ rule_type, name, target: null, account_id: null }))
  }

  if (settingsCount === 0) {
    settingsStore.put({
      ...newRecord<Settings>({
        buffer_mxn: 0,
        first_income_rule: { target_bucket: 'emergency' },
        second_income_rule: { retirement_pct: 0.2, travel_mxn: 500_000 },
        overdue_bills_from: todayIso(),
      }),
      uuid: SETTINGS_ID,
    })
  }

  await done
  for (const store of ['categories', 'savings_buckets', 'settings'] as const) notifyChange(store)
}

export interface DbSummary {
  categories: number
}

let ready: Promise<DbSummary> | null = null

export function initDb(): Promise<DbSummary> {
  ready ??= (async () => {
    await runDataMigrations()
    await seedDefaults()
    const { migrateSavingsRules, ensureSystemRules } = await import('./savingsRules')
    await migrateSavingsRules()
    await ensureSystemRules()
    await migrateScenarios()
    void ensurePersistence().catch(() => undefined)
    return { categories: await count('categories') }
  })().catch((error: unknown) => {
    ready = null
    throw error
  })

  return ready
}
