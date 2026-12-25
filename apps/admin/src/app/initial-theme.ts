import { getInitialTheme } from '@positive/ui'
import type { Theme } from '@positive/ui'

import { isCashierApp } from '../shared/config/product'
import { readTabletKey } from '../shared/tablet/tablet-key'

/**
 * Бэк-офис открывается светлым — таким его выбрал владелец 25.12.2026; тёмный
 * включается кнопкой и запоминается. Программа кассира как и раньше берёт тему
 * устройства: на стойке бывает темно, и менять ей вид никто не просил.
 */
export const adminInitialTheme = (): Theme =>
  getInitialTheme(isCashierApp() || readTabletKey() !== null ? undefined : 'light')
