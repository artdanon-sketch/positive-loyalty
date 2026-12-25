import type { ReactElement } from 'react'

/**
 * Ошибка у поля после нажатия «Отправить».
 *
 * КНОПКА НЕ МОЛЧИТ. Неактивная кнопка не объясняет, чего ей не хватает: 25.12.2026
 * владелец не смог ни начислить баллы, ни подарить подарок и решил, что всё сломано.
 * Поэтому отправку можно нажать всегда, а форма показывает ошибку у поля и ставит
 * туда фокус (`focusField`). Поле ссылается на ошибку через `aria-describedby` —
 * чтение с экрана произнесёт её вместе с полем.
 */
export function FieldError({ id, text }: { id: string; text: string | null }): ReactElement | null {
  return text === null ? null : (
    <span className="field__hint field__hint--error" id={id}>
      {text}
    </span>
  )
}
