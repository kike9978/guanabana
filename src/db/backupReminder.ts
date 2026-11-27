/** Backup timing lives apart from backup.ts, so Inicio can ask about it without loading the export and restore code. */
export const LAST_BACKUP_KEY = 'guanabana:last-backup'

export function lastBackupAt(): string | null {
  return localStorage.getItem(LAST_BACKUP_KEY)
}

const BACKUP_SNOOZE_KEY = 'guanabana:backup-snoozed'
export const BACKUP_EVERY_DAYS = 30
const SNOOZE_DAYS = 7
const DAY_MS = 86_400_000

/** A backup older than 30 days (or none) asks on Inicio, unless the user said "Ahora no" in the last week. */
export function backupReminderDue(now: Date = new Date()): { last: string | null } | null {
  const last = lastBackupAt()
  if (last && now.getTime() - new Date(last).getTime() < BACKUP_EVERY_DAYS * DAY_MS) return null
  const snoozed = localStorage.getItem(BACKUP_SNOOZE_KEY)
  if (snoozed && now.getTime() - new Date(snoozed).getTime() < SNOOZE_DAYS * DAY_MS) return null
  return { last }
}

export function snoozeBackupReminder(now: Date = new Date()): void {
  localStorage.setItem(BACKUP_SNOOZE_KEY, now.toISOString())
}
