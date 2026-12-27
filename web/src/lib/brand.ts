import type { Session } from '@shared/types.ts'
import { type Brand, type BrandFile, PLAIN_BRAND } from '@shared/look.ts'
import { useApi } from './api.ts'

export const useBrand = (): Brand => useApi<Session>('session').data?.brand ?? PLAIN_BRAND

export const brandFile = (brand: Brand, kind: BrandFile) => (brand.files[kind] ? `/brand/${kind}?v=${brand.files[kind]}` : null)
