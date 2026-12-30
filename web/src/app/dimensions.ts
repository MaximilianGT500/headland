import { t } from '../lib/i18n.ts'

const NAMES: Record<string, string> = {
  'minecraft:overworld': t`Oberwelt`,
  'minecraft:the_nether': t`Nether`,
  'minecraft:the_end': t`Ende`,
}
export const dimensionOf = (dimension: string | null) => (dimension === null ? '' : (NAMES[dimension] ?? dimension))
