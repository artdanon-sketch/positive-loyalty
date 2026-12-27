import type { AdminBirthdays, DashboardAdvice } from '@positive/contracts'

import { fill } from '../../shared/format/fill'
import type { TranslationKey } from '../../shared/i18n'

/**
 * «Сделать сегодня»: советы сервера, неотвеченные гости и дни рождения недели —
 * одним списком, у каждой строки одно действие и адрес, где его делают.
 *
 * Пустых строк не бывает: дела нет — нет и строки, а без дел скрывается весь блок.
 * Похвала вместо задачи обесценивает список: увидев её дважды, владелец перестаёт
 * сюда смотреть (docs/03, раздел 2).
 */

export type TodoIcon = 'sleep' | 'chat' | 'cake' | 'gift' | 'receipt' | 'link' | 'clock' | 'pencil'

export interface TodoItem {
  readonly id: string
  readonly icon: TodoIcon
  readonly title: string
  readonly hint: string | null
  readonly action: string
  readonly to: string
}

type Translate = (key: TranslationKey) => string
type TranslatePlural = (base: string, count: number) => string

const WEEK = 7

const hh = (hour: number): string => `${String(hour).padStart(2, '0')}:00`

/** «Сгорят 12 подарков — гости о них забыли»: до тире дело, после — пояснение. */
const split = (text: string): Pick<TodoItem, 'title' | 'hint'> => {
  const at = text.indexOf(' — ')
  const hint = at === -1 ? '' : text.slice(at + 3)

  return at === -1
    ? { title: text, hint: null }
    : { title: text.slice(0, at), hint: hint.charAt(0).toUpperCase() + hint.slice(1) }
}

/**
 * Ключи перечислены литералами, а не собраны шаблоном из `item.kind`: тип ключа
 * выводится из ru.json, поэтому забытый перевод ловит компилятор.
 */
export const adviceTodo = (
  item: DashboardAdvice,
  isOwner: boolean,
  t: Translate,
  tp: TranslatePlural,
  points = true,
): TodoItem => {
  switch (item.kind) {
    case 'PARTNERS_WAITING':
      return {
        id: item.kind,
        icon: 'link',
        ...split(
          fill(t('overview.advice.partnersWaiting.text'), {
            invites: item.invites,
            terms: item.terms,
          }),
        ),
        action: t('overview.advice.partnersWaiting.action'),
        to: '/partners',
      }
    case 'PARTNER_RECIPROCATE':
      return {
        id: item.kind,
        icon: 'link',
        ...split(
          // Форма по числу гостей: «12 гостей пришли», «21 гость пришёл».
          fill(tp('overview.advice.reciprocate', item.guests), {
            partner: item.partnerName,
            n: item.guests,
          }),
        ),
        action: t('overview.advice.reciprocate.action'),
        to: `/partners/${item.partnershipId}`,
      }
    case 'STUCK_RECEIPTS':
      return {
        id: item.kind,
        icon: 'receipt',
        ...split(`${item.receipts} ${tp('overview.advice.stuck', item.receipts)}`),
        action: t('overview.advice.stuck.action'),
        // Застрявшие чеки разбирают там, где они видны: на экране кассы.
        to: '/pos',
      }
    case 'EXPIRING_GIFTS':
      return {
        id: item.kind,
        icon: 'gift',
        ...split(
          `${item.gifts} ${fill(tp('overview.advice.expiring', item.gifts), { days: item.withinDays })}`,
        ),
        action: t('overview.advice.expiring.action'),
        to: '/guests',
      }
    case 'SLEEPING_GUESTS':
      return {
        id: item.kind,
        icon: 'sleep',
        title: `${item.guests} ${tp('overview.advice.sleeping', item.guests)}`,
        hint: t(points ? 'overview.advice.sleeping.hint' : 'overview.advice.sleeping.hint.visits'),
        // Рассылка — право владельца. Менеджеру открываются сами гости.
        action: t(isOwner ? 'overview.todo.write' : 'overview.advice.sleeping.action'),
        to: isOwner ? '/reviews?tab=broadcasts&segment=sleeping' : '/guests?sleeping=30',
      }
    case 'QUIET_HOURS':
      return {
        id: item.kind,
        icon: 'clock',
        title: `${t('overview.advice.quiet.text')} ${hh(item.fromHour)} — ${hh(item.toHour + 1)}`,
        hint: null,
        action: t('overview.advice.quiet.action'),
        to: '/operations',
      }
    case 'MANUAL_ENTRY':
      return {
        id: item.kind,
        icon: 'pencil',
        title: `${t('overview.advice.manual.text')} ${String(item.sharePct)}%`,
        hint: null,
        action: t('overview.advice.manual.action'),
        to: '/operations',
      }
  }
}

export const unansweredTodo = (
  { reviews, messages }: { reviews: number; messages: number },
  t: Translate,
  tp: TranslatePlural,
): readonly TodoItem[] => [
  ...(messages === 0
    ? []
    : [
        {
          id: 'messages',
          icon: 'chat' as const,
          title: `${String(messages)} ${tp('overview.todo.messages', messages)}`,
          hint: null,
          action: t('overview.todo.answer'),
          to: '/reviews?tab=messages',
        },
      ]),
  ...(reviews === 0
    ? []
    : [
        {
          id: 'reviews',
          icon: 'chat' as const,
          title: `${String(reviews)} ${tp('overview.todo.reviews', reviews)}`,
          hint: null,
          action: t('overview.todo.answer'),
          // Срок тот же, за который посчитано (use-unanswered.ts): иначе отзыв старше
          // месяца есть в числе, а список открывается пустым.
          to: '/reviews?answered=no&period=90d',
        },
      ]),
]

export const birthdaysTodo = (
  birthdays: AdminBirthdays | undefined,
  t: Translate,
  tp: TranslatePlural,
): readonly TodoItem[] => {
  const soon = (birthdays?.items ?? []).filter((item) => item.inDays < WEEK)
  const nearest = soon[0]

  if (nearest === undefined) {
    return []
  }

  const when =
    nearest.inDays === 0
      ? t('birthdays.today')
      : nearest.inDays === 1
        ? t('birthdays.tomorrow')
        : fill(tp('birthdays.in', nearest.inDays), { n: nearest.inDays })

  return [
    {
      id: 'birthdays',
      icon: 'cake',
      title: `${String(soon.length)} ${tp('overview.todo.birthdays', soon.length)}`,
      hint: fill(t('overview.todo.birthdays.nearest'), {
        when,
        name: nearest.displayName ?? t('guests.noName'),
      }),
      action: t('overview.todo.congratulate'),
      // Один именинник — сразу его карточка, несколько — список.
      to: soon.length === 1 ? `/guests?guest=${nearest.guestId}` : '/guests?birthday=week',
    },
  ]
}
