import { StageHeader } from '../components/StageHeader'
import type { AddPrefill } from '../app/navigation'
import { useMoneyData } from '../db/useMoneyData'
import { Plan } from './Plan'

/** Planear: ¿Puedo comprarlo? at the top, then the wish list, its scenarios and assumptions. */
export function Proyeccion({ wish }: { wish?: AddPrefill }) {
  const data = useMoneyData()
  if (!data.loaded) return null
  return <Plan data={data} wish={wish} header={<StageHeader title="Planear" share />} />
}
