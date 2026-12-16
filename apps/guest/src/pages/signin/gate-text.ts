import type { InvitePreviewDetail } from '@positive/contracts'

import type { TranslationKey } from '../../shared/i18n/dictionaries'
import type { Formatters } from '../../shared/i18n/i18n-context'

type T = (key: TranslationKey) => string

export interface GateText {
  /** Строка над цифрой: кто зовёт или кто дарит. */
  readonly lead: string
  /** Крупная цифра; null — обещать нечего. */
  readonly big: string | null
  readonly sub: string
  readonly gift: boolean
}

/**
 * Что гость прочтёт за первые две секунды. ТОЛЬКО ТО, ЧТО НАСТРОЕНО: подарок выключен —
 * говорим про процент, нет и его — без цифр. Выдуманная сумма обернулась бы спором на кассе.
 */
export function gateText(
  preview: InvitePreviewDetail,
  t: T,
  format: Pick<Formatters, 'bahtShort' | 'percent'>,
): GateText {
  const { brandName: venue, inviterName, welcome, mode, earnRate = 0 } = preview
  // format.percent — число без знака: «%» в словарях стоит рядом с ним.
  const rate = `${format.percent(earnRate)}%`
  const fill = (key: TranslationKey): string =>
    t(key)
      .replace('{venue}', venue)
      .replace('{name}', inviterName ?? '')
      .replace('{rate}', rate)
  const invited = inviterName !== null
  const discount = mode === 'DISCOUNT'

  if (welcome !== null) {
    const gift = t(welcome.trigger === 'ON_JOIN' ? 'gate.gift.visit' : 'gate.gift.purchase')
    const then = earnRate === 0 ? '' : fill(discount ? 'gate.thenDiscount' : 'gate.thenPoints')

    return {
      lead: fill(invited ? 'gate.lead.invited' : 'gate.lead.gift'),
      big: format.bahtShort(welcome.amount),
      sub: `${gift} ${then}`.trim(),
      gift: true,
    }
  }

  const sub =
    earnRate === 0 ? 'gate.sub.plain' : discount ? 'gate.sub.discount' : 'gate.sub.cashback'

  return {
    lead: invited ? fill('gate.lead.invited') : venue,
    big: earnRate === 0 ? null : rate,
    sub: t(sub),
    gift: false,
  }
}
