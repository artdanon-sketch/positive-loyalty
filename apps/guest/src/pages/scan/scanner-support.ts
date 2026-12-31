import { HumanCode, siteLinkCodeFromUrl } from '@positive/contracts'

import { publicCardUrl } from '../../shared/config/public-url'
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
 * `own` — QR «Открыть на другом телефоне»: ссылка на саму карту, которая здесь уже открыта.
 * Остальное — не наш код. Без побочных эффектов: запоминает вызывающий.
 */
export type ScanResult =
  | { kind: 'link'; invite: PendingInvite }
  /** QR сайта заведения «подключить карту к заказу» (`/l/<код>`, 31.12.2026). */
  | { kind: 'site'; code: string }
  | { kind: 'code'; code: string }
  | { kind: 'own' }
  | { kind: 'unknown' }

export function classifyScan(raw: string): ScanResult {
  // Гость с программой наводит на QR сайта её же сканер, а не камеру телефона.
  const site = /^https?:\/\//i.test(raw.trim()) ? siteLinkCodeFromUrl(raw.trim()) : null
  if (site !== null) {
    return { kind: 'site', code: site }
  }
  const invite = inviteFromLink(raw)
  if (invite !== null) {
    return { kind: 'link', invite }
  }
  if (isCardLink(raw)) {
    return { kind: 'own' }
  }
  const code = HumanCode.safeParse(raw.trim().replace(/[\s-]/g, ''))
  return code.success ? { kind: 'code', code: code.data } : { kind: 'unknown' }
}

const isCardLink = (raw: string): boolean => {
  try {
    const url = new URL(raw.trim())

    return (
      (url.hostname === 't.me' && url.searchParams.get('startapp') === '') ||
      (url.origin === publicCardUrl() && url.pathname === '/' && url.search === '')
    )
  } catch {
    return false
  }
}
