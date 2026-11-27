import { StageHeader } from '../components/StageHeader'
import { useMoneyData } from '../db/useMoneyData'
import { Plan } from './Plan'

/** Planear: ¿Puedo comprarlo? at the top, then the wish list, its scenarios and assumptions. */
export function Proyeccion() {
  const data = useMoneyData()
  if (!data.loaded) return null
  return <Plan data={data} header={<StageHeader title="Planear" share />} />
}
