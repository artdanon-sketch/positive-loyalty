import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

import { useErrorText } from '../../../shared/errors/error-text'
import { useT } from '../../../shared/i18n/i18n-context'
import { clearGift, giftShown, readGift } from '../../../shared/invite/pending-gift'
import { useClaimGift } from '../hooks'

/**
 * Ответ не окончательный: ключ не забываем, гость нажмёт «Повторить» или зайдёт позже.
 * `need_phone` — тоже: подтвердит номер, и подарок ляжет сам. Гостем заведения он ещё не стал,
 * поэтому без ключа код не нашёлся бы и по номеру.
 */
const RETRY = new Set<string>(['unavailable', 'too_many', 'need_phone'])

/** Подарок по ссылке владельца: забираем сами, как только открылась страница. */
export function GiftClaim(): ReactElement | null {
  const t = useT()
  const errorText = useErrorText()
  const [gift] = useState(readGift)
  const { mutate, data, error, isPending } = useClaimGift()
  // Strict Mode монтирует эффекты дважды.
  const started = useRef(false)

  const claim = useCallback(() => {
    if (gift === null) return
    mutate(gift, {
      onSuccess: (answer) => {
        if (answer.ok || !RETRY.has(answer.problem)) clearGift()
      },
    })
  }, [gift, mutate])

  useEffect(() => {
    giftShown()
    if (started.current) return
    started.current = true
    claim()
  }, [claim])

  if (gift === null) return null
  if (data?.ok === true) {
    return (
      <p className="promo-form__ok" role="status">
        {data.already
          ? t('promoCodes.invite.already')
          : data.senderName === null
            ? t('promoCodes.invite.added')
            : t('promoCodes.invite.addedFrom').replace('{name}', data.senderName)}
      </p>
    )
  }
  if (isPending) {
    return <p className="scan__note">{t('promoCodes.invite.pending')}</p>
  }
  if (error === null && data === undefined) return null

  const problem = data?.ok === false ? data.problem : null
  return (
    <div role="alert">
      <p className="scan__error">
        {problem === null
          ? errorText(error)
          : problem === 'not_found'
            ? t('promoCodes.invite.notFound')
            : t(`promoCodes.problem.${problem}`)}
      </p>
      {problem === null || RETRY.has(problem) ? (
        <button className="scan__submit" type="button" onClick={claim}>
          {t('promoCodes.invite.retry')}
        </button>
      ) : null}
    </div>
  )
}
