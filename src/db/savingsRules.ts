import { buildDefaultRules } from '../lib/savingsRules'
import { complete, newRecord, notifyChange, openDb, settle, writeAcross } from './db'
import { SETTINGS_ID } from './migrations'
import type { SavingsBucket, SavingsRule, Settings } from './types'

function getAllIn<T>(tx: IDBTransaction, store: string): Promise<T[]> {
  return settle(tx.objectStore(store).getAll()) as Promise<T[]>
}

/**
 * One-shot: seed system (+ legacy custom income_share) rules, clear income_share on buckets,
 * mark settings.savings_rules_migrated.
 */
export async function migrateSavingsRules(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['settings', 'savings_buckets', 'savings_rules'], 'readwrite')
  const done = complete(tx)
  const settingsStore = tx.objectStore('settings')
  const bucketStore = tx.objectStore('savings_buckets')
  const ruleStore = tx.objectStore('savings_rules')
  const settings = (await settle(settingsStore.get(SETTINGS_ID))) as Settings | undefined
  const [buckets, existing] = await Promise.all([getAllIn<SavingsBucket>(tx, 'savings_buckets'), getAllIn<SavingsRule>(tx, 'savings_rules')])

  if (settings?.savings_rules_migrated && existing.length > 0) {
    await done
    return
  }
  // Fresh install: seed creates buckets first; call again after seedDefaults.
  if (buckets.length === 0) {
    await done
    return
  }

  const now = new Date().toISOString()
  let wroteRules = false
  if (existing.length === 0) {
    for (const row of buildDefaultRules(buckets, settings?.second_income_rule)) {
      ruleStore.put(newRecord<SavingsRule>(row))
      wroteRules = true
    }
  }

  let clearedShares = false
  for (const bucket of buckets) {
    if (!bucket.income_share) continue
    bucketStore.put({ ...bucket, income_share: null, updated_at: now })
    clearedShares = true
  }

  if (settings) {
    settingsStore.put({ ...settings, savings_rules_migrated: true, updated_at: now })
  }

  await done
  notifyChange('settings')
  if (wroteRules) notifyChange('savings_rules')
  if (clearedShares) notifyChange('savings_buckets')
}

/** Ensure system rules exist after seed created new system buckets (fresh install race). */
export async function ensureSystemRules(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(['settings', 'savings_buckets', 'savings_rules'], 'readwrite')
  const done = complete(tx)
  const [buckets, rules, settings] = await Promise.all([
    getAllIn<SavingsBucket>(tx, 'savings_buckets'),
    getAllIn<SavingsRule>(tx, 'savings_rules'),
    settle(tx.objectStore('settings').get(SETTINGS_ID)) as Promise<Settings | undefined>,
  ])
  const have = new Set(rules.map((rule) => rule.system_key).filter(Boolean))
  const missing = buildDefaultRules(buckets, settings?.second_income_rule).filter(
    (row) => row.system_key && !have.has(row.system_key),
  )
  // Only add missing system rows; never re-add customs from cleared income_share.
  for (const row of missing.filter((row) => row.system_key)) {
    tx.objectStore('savings_rules').put(newRecord<SavingsRule>(row))
  }
  await done
  if (missing.some((row) => row.system_key)) notifyChange('savings_rules')
}

export async function putSavingsRule(rule: SavingsRule): Promise<void> {
  const updated: SavingsRule = { ...rule, updated_at: new Date().toISOString() }
  await writeAcross([{ store: 'savings_rules', put: [updated] }])
}

export async function putSavingsRules(rules: SavingsRule[]): Promise<void> {
  const now = new Date().toISOString()
  await writeAcross([{ store: 'savings_rules', put: rules.map((rule) => ({ ...rule, updated_at: now })) }])
}

export async function createSavingsRule(
  fields: Omit<SavingsRule, 'uuid' | 'updated_at'>,
): Promise<SavingsRule> {
  const rule = newRecord<SavingsRule>(fields)
  await writeAcross([{ store: 'savings_rules', put: [rule] }])
  return rule
}

export async function deleteSavingsRule(rule: SavingsRule): Promise<void> {
  await writeAcross([{ store: 'savings_rules', delete: [rule.uuid] }])
}
