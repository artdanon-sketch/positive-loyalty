import { HumanCode } from '@positive/contracts'

import { inviteFromLink } from '../../shared/invite/pending-invite'
import type { PendingInvite } from '../../shared/invite/pending-invite'

/**
 * Штатный `BarcodeDetector` браузера — тот же выбор, что у сканера кассы бэк-офиса
 * (apps/admin/src/pages/pos/components/scanner-support.ts): без библиотеки в 60–200 КБ.
 * Есть в Chrome на Android и в его вебвью (APK); в Safari нет — там только ручной ввод.
 */
export interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<{ readonly rawValue: string }[]>
}

export type BarcodeDetectorConstructor = new (options?: {
  formats?: string[]
}) => BarcodeDetectorLike

export const getDetector = (): BarcodeDetectorConstructor | undefined =>
  (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector

/**
 * Что прочитали: ссылка заведения или приглашения — вступить (карта подхватит),
 * восемь букв и цифр — код приглашения, который нужно привязать к заведению.
 * Остальное — не наш код. Без побочных эффектов: запоминает вызывающий.
 */
export type ScanResult =
  { kind: 'link'; invite: PendingInvite } | { kind: 'code'; code: string } | { kind: 'unknown' }

export function classifyScan(raw: string): ScanResult {
  const invite = inviteFromLink(raw)
  if (invite !== null) {
    return { kind: 'link', invite }
  }
  const code = HumanCode.safeParse(raw.trim().replace(/[\s-]/g, ''))
  return code.success ? { kind: 'code', code: code.data } : { kind: 'unknown' }
}
