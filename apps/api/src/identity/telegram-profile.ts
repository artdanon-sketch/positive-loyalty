import type { TelegramApi } from './telegram-api'

/**
 * Что человек читает в боте до «Начать» и в его профиле. docs/02, раздел 1.3.4.
 *
 * Текст «для всех языков» владелец ставит сам в @BotFather (27.12.2026), двуязычный. Здесь —
 * тот же текст отдельно по-русски, по-английски и по-тайски: Telegram покажет нужный.
 */
const PROFILE = {
  ru: {
    about: 'Карта гостя: баллы, штампы и подарки заведений Пхукета',
    description:
      'Одна карта для кафе, ресторанов и массажа на Пхукете.\n\n' +
      '• копите баллы и штампы\n• получайте подарки и промокоды\n• заказывайте еду\n\n' +
      'Нажмите «Начать», чтобы открыть карту.',
  },
  en: {
    about: 'Guest card: points, stamps and gifts in Phuket',
    description:
      'One card for cafes, restaurants and massage in Phuket.\n\n' +
      '• collect points and stamps\n• get gifts and promo codes\n• order food\n\n' +
      'Tap “Start” to open your card.',
  },
  th: {
    about: 'บัตรสมาชิก: คะแนน แสตมป์ และของขวัญจากร้านในภูเก็ต',
    description:
      'บัตรเดียวสำหรับคาเฟ่ ร้านอาหาร และร้านนวดในภูเก็ต\n\n' +
      '• สะสมคะแนนและแสตมป์\n• รับของขวัญและโค้ดส่วนลด\n• สั่งอาหาร\n\n' +
      'กด “Start” เพื่อเปิดบัตร',
  },
} as const

/** Пишем только то, чего ещё нет: сервер перезапускается часто, а частые правки Telegram не любит. */
export const describeBot = async (api: TelegramApi): Promise<void> => {
  for (const [language, { about, description }] of Object.entries(PROFILE)) {
    if ((await api.getDescription(language)) !== description) {
      await api.setDescription(language, description)
    }
    if ((await api.getShortDescription(language)) !== about) {
      await api.setShortDescription(language, about)
    }
  }
}
