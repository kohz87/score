import type { ProviderItem } from '@score/contract'

export type ProviderBase = Omit<ProviderItem, 'usedBy'>
