import { useEffect, useState } from 'react'
import { READ_FAILED, reportError } from '../app/errors'
import { getAll, onStoreChange, type StoreName } from './db'
import type { BaseRecord } from './types'

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

export function useRecords<T extends BaseRecord>(store: StoreName): T[] | null {
  const [records, setRecords] = useState<T[] | null>(null)

  useEffect(() => {
    let active = true
    let stale = false
    const load = () => {
      // A change from another window while this one is in the background waits until it is shown again, so a
      // hidden copy doesn't reopen the database just before Android freezes it.
      if (isHidden()) {
        stale = true
        return
      }
      stale = false
      getAll<T>(store)
        .then((rows) => {
          if (active) setRecords(rows)
        })
        .catch((error: unknown) => {
          console.error(error)
          if (active) reportError(READ_FAILED)
        })
    }
    const onVisible = () => {
      if (stale && !isHidden()) load()
    }
    load()
    const unsubscribe = onStoreChange(store, load)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [store])

  return records
}
