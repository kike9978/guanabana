import { getAll, newRecord, putMany } from './db'
import type { FxTrip } from './types'

export async function listFxTrips(): Promise<FxTrip[]> {
  return getAll<FxTrip>('fx_trips')
}

export async function saveFxTrip(
  previous: FxTrip | undefined,
  fields: Omit<FxTrip, 'uuid' | 'updated_at'>,
): Promise<FxTrip> {
  const row: FxTrip = previous
    ? { ...previous, ...fields, updated_at: new Date().toISOString() }
    : newRecord<FxTrip>(fields)
  await putMany('fx_trips', [row])
  return row
}

export async function setFxTripArchived(trip: FxTrip, archived: boolean): Promise<void> {
  await putMany('fx_trips', [{ ...trip, archived, updated_at: new Date().toISOString() }])
}
