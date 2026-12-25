import { describe, expect, it } from 'vitest'

import { pluralKey, t } from '../../shared/i18n'
import { adviceTodo, birthdaysTodo, unansweredTodo } from './todo'

const tPlural = (base: string, count: number): string => t(pluralKey(base, count, 'ru'))

const guest = (id: string, inDays: number, displayName: string | null = 'Анна') => ({
  guestId: id,
  displayName,
  birthday: '12-27',
  inDays,
})

describe('Сделать сегодня', () => {
  it('ДАВНО НЕ БЫЛИ: ВЛАДЕЛЬЦА ВЕДЁТ В РАССЫЛКУ ИМ, МЕНЕДЖЕРА — К САМИМ ГОСТЯМ', () => {
    const advice = { kind: 'SLEEPING_GUESTS', guests: 26 } as const

    // Рассылка — право владельца: менеджер по такой ссылке упёрся бы в пустую вкладку.
    expect(adviceTodo(advice, true, t, tPlural).to).toBe('/reviews?tab=broadcasts&segment=sleeping')
    expect(adviceTodo(advice, false, t, tPlural).to).toBe('/guests?sleeping=30')
  })

  it('неотвеченных нет — нет и строк', () => {
    expect(unansweredTodo({ reviews: 0, messages: 0 }, t, tPlural)).toEqual([])
    expect(unansweredTodo({ reviews: 0, messages: 2 }, t, tPlural).map((item) => item.id)).toEqual([
      'messages',
    ])
  })

  it('ОТЗЫВЫ ОТКРЫВАЮТСЯ ЗА ТОТ ЖЕ СРОК, ЗА КОТОРЫЙ ПОСЧИТАНЫ', () => {
    expect(unansweredTodo({ reviews: 1, messages: 0 }, t, tPlural)[0]?.to).toBe(
      '/reviews?answered=no&period=90d',
    )
  })

  it('ДНИ РОЖДЕНИЯ: ОДИН — СРАЗУ В КАРТОЧКУ, НЕСКОЛЬКО — В СПИСОК, ДАЛЬШЕ НЕДЕЛИ НЕ СЧИТАЕМ', () => {
    expect(birthdaysTodo(undefined, t, tPlural)).toEqual([])
    expect(birthdaysTodo({ items: [guest('a', 9)] } as never, t, tPlural)).toEqual([])
    expect(
      birthdaysTodo({ items: [guest('a', 0), guest('b', 12)] } as never, t, tPlural)[0]?.to,
    ).toBe('/guests?guest=a')
    expect(
      birthdaysTodo({ items: [guest('a', 0), guest('b', 3)] } as never, t, tPlural)[0]?.to,
    ).toBe('/guests?birthday=week')
  })
})
