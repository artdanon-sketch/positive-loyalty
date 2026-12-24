import { useState } from 'react'
import type { ReactElement } from 'react'

import { fill } from '../../../shared/format/fill'
import { formatBirthday } from '../../../shared/format/format'
import { useT } from '../../../shared/i18n'
import { useNearestBirthdays } from '../hooks'

const FEW = 6

/**
 * «Ближайшие дни рождения» — месяц вперёд (владелец 25.12.2026: «есть ли возможность видеть
 * дни рождения?»). Сколько гостей дату не указали — рядом: без этой строки короткий список
 * читался бы как «больше праздников нет». Не загрузилось — блока нет, список гостей важнее.
 */
export function GuestBirthdays({
  onOpen,
}: {
  onOpen: (guestId: string) => void
}): ReactElement | null {
  const t = useT()
  const [all, setAll] = useState(false)
  const { data } = useNearestBirthdays()

  // Сервер прежней версии на этот адрес отвечает не тем — блок просто не показываем.
  if (data?.withoutBirthday === undefined || data.guests === 0) {
    return null
  }

  const when = (inDays: number): string =>
    inDays === 0
      ? t('birthdays.today')
      : inDays === 1
        ? t('birthdays.tomorrow')
        : fill(t('birthdays.inDays'), { n: inDays })

  return (
    <section className="panel" aria-labelledby="birthdays-title">
      <h2 className="panel__title" id="birthdays-title">
        {t('birthdays.title')}
      </h2>
      {data.items.length === 0 ? (
        <p className="birthdays__note">{t('birthdays.none')}</p>
      ) : (
        <ul className="birthdays">
          {(all ? data.items : data.items.slice(0, FEW)).map((item) => (
            <li key={item.guestId}>
              <button
                className="birthdays__item"
                type="button"
                onClick={() => {
                  onOpen(item.guestId)
                }}
              >
                <b>{item.displayName ?? t('guests.noName')}</b>
                <span className="birthdays__date">{formatBirthday(item.birthday)}</span>
                <span className="birthdays__phone">{item.phone}</span>
                <span className={`chip ${item.inDays === 0 ? 'chip--good' : 'chip--neutral'}`}>
                  {when(item.inDays)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.items.length > FEW && !all ? (
        <button
          className="link-button birthdays__more"
          type="button"
          onClick={() => {
            setAll(true)
          }}
        >
          {fill(t('birthdays.all'), { n: data.items.length })}
        </button>
      ) : null}
      {data.total > data.items.length ? (
        <p className="birthdays__note">
          {fill(t('birthdays.shown'), { n: data.items.length, total: data.total })}
        </p>
      ) : null}
      <p className="birthdays__note">
        {fill(t('birthdays.without'), { n: data.withoutBirthday, total: data.guests })}
      </p>
    </section>
  )
}
