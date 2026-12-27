import type { PosGuest } from '@positive/contracts'
import { useEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import { useT } from '../../../shared/i18n'
import { useFindGuest, usePosConfig } from '../hooks'
import { isNetworkFailure } from '../offline-queue'
import { useWide } from '../use-wide'
import { Keypad } from './keypad'
import { Problem } from './problem'
import { QrScanner } from './qr-scanner'

/** Через сколько камера снова ищет код после отказа: сразу — она читала бы тот же самый. */
const RESCAN_MS = 2_500

/** Шесть цифр — код с карты гостя, всё остальное — телефон. */
const lookupOf = (value: string): { code: string } | { phone: string } => {
  const text = value.trim()
  return /^\d{6}$/.test(text) ? { code: text } : { phone: text }
}

/**
 * Шаг 1: кто перед кассой. Камера и поле рядом, и поле одно: кассир не выбирает,
 * код у него или телефон, — это видно по цифрам.
 */
export function FindStep({
  onFound,
  onOffline,
  offlineHint = false,
  aside,
}: {
  onFound: (guest: PosGuest) => void
  onOffline: (phone: string) => void
  /** Без баллов чек вслепую не примут: говорим, что отметки нет и что делать. */
  offlineHint?: boolean
  /** Под камерой: последние операции. */
  aside: ReactNode
}): ReactElement {
  const t = useT()
  const wide = useWide()
  const find = useFindGuest()
  const config = usePosConfig()
  const [value, setValue] = useState('')
  const [scan, setScan] = useState(0)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
      }
    },
    [],
  )

  const lookup = (input: Parameters<typeof find.mutate>[0]): void => {
    find.mutate(input, {
      onSuccess: onFound,
      onError: (error) => {
        if (input.token !== undefined) {
          // Прочитав код, камера останавливается. Не подошёл — без перезапуска
          // она так и стояла бы чёрной, пока кассир не выйдет с экрана.
          timer.current = window.setTimeout(() => {
            setScan((count) => count + 1)
          }, RESCAN_MS)
        }
        // Сеть пропала, а телефон гость уже назвал — этого хватит, чтобы принять чек
        // и досчитать потом. Код карты и QR к возвращению связи протухнут; а где
        // баллы ведёт касса POSitive, принимать чек здесь незачем.
        if (
          isNetworkFailure(error) &&
          input.phone !== undefined &&
          config.data?.posCounts !== true
        ) {
          onOffline(input.phone)
        }
      },
    })
  }

  return (
    <div className="till-grid" data-quiet-update="">
      <div className="till-grid__side">
        <QrScanner
          key={scan}
          onFound={(token) => {
            lookup({ token })
          }}
        />
        {wide ? aside : null}
      </div>

      <form
        className="till-grid__main"
        onSubmit={(event) => {
          event.preventDefault()
          lookup(lookupOf(value))
        }}
      >
        <label className="till-field">
          <span className="sr-only">{t('pos.phone.label')}</span>
          <input
            className="till-input"
            // Ни подсказок, ни автозаполнения: планшет общий, а контакты чужие.
            type="tel"
            inputMode={wide ? 'none' : 'tel'}
            autoComplete="off"
            // Планшет: можно сразу набирать, а сканер-клавиатура попадёт в поле. На телефоне
            // фокус поднял бы системную клавиатуру поверх камеры.
            autoFocus={wide}
            placeholder={t('pos.phone.label')}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
            }}
          />
        </label>
        {wide ? <Keypad value={value} onChange={setValue} extra="+" /> : null}
        <button
          className="till-action till-action--dark till-action--center"
          type="submit"
          disabled={find.isPending || value.trim() === ''}
        >
          {find.isPending ? t('common.loading') : t('pos.phone.find')}
        </button>

        {find.isError ? (
          <Problem title={t('pos.find.failed')}>
            {!isNetworkFailure(find.error)
              ? find.error.message
              : t(offlineHint ? 'pos.visits.findOffline' : 'login.error.network')}
          </Problem>
        ) : null}
      </form>

      {wide ? null : aside}
    </div>
  )
}
