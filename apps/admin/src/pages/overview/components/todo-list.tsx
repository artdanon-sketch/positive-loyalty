import type { DashboardAdvice } from '@positive/contracts'
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useAuth } from '../../../shared/auth/auth-context'
import { useT, useTPlural } from '../../../shared/i18n'
import { useNearestBirthdays } from '../../guests/hooks'
import { useUnanswered } from '../../reviews/use-unanswered'
import { adviceTodo, birthdaysTodo, unansweredTodo } from '../todo'
import { TodoGlyph } from './todo-icon'

/** «Сделать сегодня»: что в списке и почему — в todo.ts. Дел нет — нет и блока. */
export function TodoList({
  advice,
  points = true,
}: {
  advice: readonly DashboardAdvice[]
  points?: boolean
}): ReactElement | null {
  const t = useT()
  const tp = useTPlural()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const unanswered = useUnanswered()
  const birthdays = useNearestBirthdays()

  // Сначала живые люди: гость, который ждёт ответа, важнее совета про часы.
  const items = [
    ...unansweredTodo(unanswered, t, tp),
    ...birthdaysTodo(birthdays.data, t, tp),
    ...advice.map((item) => adviceTodo(item, isOwner, t, tp, points)),
  ]

  if (items.length === 0) {
    return null
  }

  return (
    <section className="overview__part" aria-labelledby="todo-title">
      <h2 className="overview__title" id="todo-title">
        {t('overview.advice.title')}
      </h2>
      <ul className="todo">
        {items.map((item) => (
          <li className="todo__item" key={item.id}>
            <TodoGlyph name={item.icon} />
            <div className="todo__text">
              <b>{item.title}</b>
              {item.hint === null ? null : <p>{item.hint}</p>}
            </div>
            <Link className="button todo__action" to={item.to}>
              {item.action}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
