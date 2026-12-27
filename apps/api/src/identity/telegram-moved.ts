/**
 * «Бот переехал»: ответ прежнего бота гостей. docs/02, раздел 1.3.4.
 *
 * ХВОСТ ССЫЛКИ НЕ ТЕРЯЕТСЯ. Старый QR друга, промокод, проба опроса и вход приходят прежнему
 * боту как `/start <хвост>`. Разбирает хвост новый бот — здесь он только переезжает в ссылку.
 */

/** Алфавит и предел параметра `start` у Telegram. Другого в ссылку не подставляем. */
const START_PARAM = /^[A-Za-z0-9_-]{1,64}$/

export const movedUrl = (username: string, payload: string | null): string =>
  `https://t.me/${username}${
    payload !== null && START_PARAM.test(payload) ? `?start=${payload}` : ''
  }`

const WORDS = {
  ru: (bot: string) => ({
    text:
      `BonusOK переехал в нового бота: @${bot}\n\n` +
      'Ваша карта, баллы, штампы и подарки на месте. Нажмите кнопку ниже, а в новом боте — ' +
      '«Начать»: сообщения будут приходить туда.',
    button: 'Перейти в нового бота',
  }),
  en: (bot: string) => ({
    text:
      `BonusOK has moved to a new bot: @${bot}\n\n` +
      'Your card, points, stamps and gifts are safe. Tap the button below, then tap “Start” in ' +
      'the new bot: messages will come there.',
    button: 'Open the new bot',
  }),
  th: (bot: string) => ({
    text:
      `BonusOK ย้ายไปบอทใหม่แล้ว: @${bot}\n\n` +
      'บัตร คะแนน แสตมป์ และของขวัญของคุณยังอยู่ครบ กดปุ่มด้านล่าง แล้วกด “Start” ในบอทใหม่ ' +
      'ข้อความจะส่งไปที่นั่น',
    button: 'เปิดบอทใหม่',
  }),
}

/** `locale` — язык Telegram или карты; незнакомый получает английский, как и вся карта. */
export const movedMessage = (
  username: string,
  locale: string,
  payload: string | null = null,
): { readonly text: string; readonly button: { readonly text: string; readonly url: string } } => {
  const { text, button } = (locale === 'ru' ? WORDS.ru : locale === 'th' ? WORDS.th : WORDS.en)(
    username,
  )
  return { text, button: { text: button, url: movedUrl(username, payload) } }
}
