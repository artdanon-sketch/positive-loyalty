import { useRef, useState } from 'react'
import type { ReactElement } from 'react'
import {
  defaultSpecialText,
  SPECIAL_LANGS,
  SPECIAL_TEXT_MAX,
  SPECIAL_TOKENS,
  unknownTokens,
} from '@positive/contracts'
import type { SpecialLang, SpecialToken } from '@positive/contracts'

import { bahtToMinor } from '../../../shared/format/baht-input'
import { fill } from '../../../shared/format/fill'
import { useLocale, useT } from '../../../shared/i18n'
import { isCross } from '../draft'
import type { SpecialDraft } from '../draft'

/**
 * Сообщение гостю на трёх языках. Поле показывает текст, который уйдёт: пока владелец его
 * не тронул — наш, и он сам меняется вместе с условиями. Стёр своё — вернулся наш.
 */

const LANG_NAMES: Readonly<Record<SpecialLang, string>> = {
  ru: 'Русский',
  en: 'English',
  th: 'ไทย',
}

const TOKENS: readonly SpecialToken[] = ['gift', 'when', 'until', 'min', 'venue', 'where']

export function MessageField({
  draft,
  onChange,
}: {
  draft: SpecialDraft
  onChange: (next: SpecialDraft) => void
}): ReactElement {
  const t = useT()
  const [lang, setLang] = useState<SpecialLang>(useLocale())
  const area = useRef<HTMLTextAreaElement | null>(null)
  const cross = isCross(draft)

  const own = draft.texts[lang]
  const text =
    own === ''
      ? defaultSpecialText(
          { startsInDays: 1, minCheck: bahtToMinor(draft.useMinCheck) },
          lang,
          cross,
        )
      : own
  const unknown = unknownTokens(text)

  const write = (next: string): void => {
    onChange({ ...draft, texts: { ...draft.texts, [lang]: next } })
  }

  const insert = (token: SpecialToken): void => {
    // Подстановка — словами языка текста: в русском {когда}, в английском и тайском {when}.
    const value = SPECIAL_TOKENS[token][lang === 'ru' ? 0 : 1]
    const start = area.current?.selectionStart ?? text.length
    const end = area.current?.selectionEnd ?? text.length
    write(text.slice(0, start) + value + text.slice(end))
    area.current?.focus()
  }

  return (
    <section className="panel">
      <h2 className="constructor__section">{t('special.section.message')}</h2>
      <div className="filter-chips" role="group" aria-label={t('special.message.lang')}>
        {SPECIAL_LANGS.map((option) => (
          <button
            key={option}
            className={
              option === lang ? 'chip chip--good filter-chip' : 'chip chip--neutral filter-chip'
            }
            type="button"
            aria-pressed={option === lang}
            onClick={() => {
              setLang(option)
            }}
          >
            {LANG_NAMES[option]}
          </button>
        ))}
      </div>

      <div className="field">
        <label className="field__label" htmlFor="special-text">
          {t('special.message.text')}
        </label>
        <textarea
          id="special-text"
          ref={area}
          className="field__input special-text"
          rows={5}
          maxLength={SPECIAL_TEXT_MAX}
          value={text}
          onChange={(event) => {
            write(event.target.value)
          }}
        />
        {unknown.length === 0 ? null : (
          <span className="field__hint field__hint--error" role="alert">
            {fill(t('special.message.unknown'), { token: unknown[0] ?? '' })}
          </span>
        )}
      </div>

      <div className="filter-chips" role="group" aria-label={t('special.message.insert')}>
        <span className="field__hint">{t('special.message.insert')}</span>
        {TOKENS.filter((token) => cross || token !== 'where').map((token) => (
          <button
            key={token}
            className="chip chip--neutral filter-chip"
            type="button"
            onClick={() => {
              insert(token)
            }}
          >
            {t(`special.token.${token}`)}
          </button>
        ))}
      </div>

      <label className="toggle">
        <input
          type="checkbox"
          checked={draft.reminder}
          onChange={(event) => {
            onChange({ ...draft, reminder: event.target.checked })
          }}
        />
        <span className="toggle__text">
          <b>{t('special.message.reminder')}</b>
        </span>
      </label>
    </section>
  )
}
