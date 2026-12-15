/**
 * Когда гость в последний раз открывал «Уведомления» — для счётчика на колокольчике.
 *
 * НА ТЕЛЕФОНЕ, А НЕ НА СЕРВЕРЕ. Сервер помнит просмотр каждой новости (`NewsView`) ради
 * статистики заведения, но отдаёт ленту целиком: «новое для колокольчика» — вопрос
 * экрана, а не данных. Другой телефон того же гостя покажет счётчик заново — это честно:
 * там он новостей и правда не видел.
 */
const KEY = 'positive.guest.bell-seen'

export function bellSeenAt(): number {
  try {
    return Number(window.localStorage.getItem(KEY) ?? 0) || 0
  } catch {
    return 0
  }
}

export function markBellSeen(now = Date.now()): void {
  try {
    window.localStorage.setItem(KEY, String(now))
  } catch {
    // Приватный режим: счётчик покажется ещё раз — не беда.
  }
}

/** Сколько новостей вышло после последнего открытия «Уведомлений». */
export function freshCount(
  items: readonly { publishedAt: string }[],
  seenAt = bellSeenAt(),
): number {
  return items.filter((item) => Date.parse(item.publishedAt) > seenAt).length
}
