/**
 * Что бот говорит гостю в переписке с заведением. Язык — гостя (docs/04, раздел 7);
 * незнакомый язык — английский: китайскому гостю он понятнее русского.
 */

type Lang = 'ru' | 'en' | 'th'

const langOf = (locale: string): Lang =>
  locale.startsWith('ru') ? 'ru' : locale.startsWith('th') ? 'th' : 'en'

interface Texts {
  readonly open: string
  readonly openCard: string
  readonly hint: string
  readonly passed: (venue: string) => string
  readonly notPassed: string
  readonly tooOften: string
  readonly textOnly: string
  readonly which: (venues: string) => string
  readonly nobody: string
  readonly unknownChat: string
  readonly stopped: (venues: string) => string
  readonly nothingToStop: string
}

const TEXTS: Readonly<Record<Lang, Texts>> = {
  ru: {
    open: 'Открыть переписку',
    openCard: 'Открыть карту',
    hint: 'Ответить можно прямо здесь. Не хотите получать такие сообщения — отправьте /stop',
    passed: (venue) => `Передали: ${venue}. Ответ придёт сюда.`,
    notPassed: 'Не получилось передать сообщение. Отправьте его ещё раз чуть позже.',
    tooOften: 'Слишком много сообщений подряд. Подождите десять минут.',
    textOnly: 'Пока передаём только текст. Напишите, пожалуйста, словами.',
    which: (venues) =>
      `Вам писали: ${venues}. Нажмите на нужное сообщение, выберите «Ответить» — и мы передадим ваш ответ.`,
    nobody: 'Чтобы написать заведению, откройте карту: «Профиль» → «Сообщения».',
    unknownChat:
      'Мы пока не знаем вашу карту. Откройте её в приложении и нажмите «Получать сообщения от заведения».',
    stopped: (venues) =>
      `Переписка остановлена: ${venues}. Личных сообщений больше не будет. Напишете сами — переписка откроется снова.`,
    nothingToStop: 'Открытых переписок нет.',
  },
  en: {
    open: 'Open the chat',
    openCard: 'Open my card',
    hint: 'You can reply right here. To stop these messages, send /stop',
    passed: (venue) => `Passed on to ${venue}. The reply will come here.`,
    notPassed: 'We could not pass your message on. Please send it again a little later.',
    tooOften: 'Too many messages in a row. Please wait ten minutes.',
    textOnly: 'We can only pass on text for now. Please write it in words.',
    which: (venues) =>
      `You have messages from: ${venues}. Tap the right message, choose “Reply”, and we will pass your answer on.`,
    nobody: 'To write to a venue, open your card: “Profile” → “Messages”.',
    unknownChat:
      'We do not know your card yet. Open it in the app and tap “Get messages from this venue”.',
    stopped: (venues) =>
      `Chat stopped: ${venues}. No more personal messages. Write first and the chat opens again.`,
    nothingToStop: 'You have no open chats.',
  },
  th: {
    open: 'เปิดแชท',
    openCard: 'เปิดบัตรของฉัน',
    hint: 'ตอบกลับได้ที่นี่เลย หากไม่ต้องการรับข้อความแบบนี้ ส่ง /stop',
    passed: (venue) => `ส่งต่อให้ ${venue} แล้ว คำตอบจะมาที่นี่`,
    notPassed: 'ส่งต่อข้อความไม่สำเร็จ กรุณาส่งอีกครั้งในภายหลัง',
    tooOften: 'ส่งข้อความถี่เกินไป กรุณารอสิบนาที',
    textOnly: 'ตอนนี้ส่งต่อได้เฉพาะข้อความตัวอักษร กรุณาพิมพ์เป็นข้อความ',
    which: (venues) =>
      `คุณมีข้อความจาก: ${venues} แตะข้อความที่ต้องการ เลือก “ตอบกลับ” แล้วเราจะส่งต่อคำตอบให้`,
    nobody: 'หากต้องการเขียนถึงร้าน เปิดบัตรของคุณ: “โปรไฟล์” → “ข้อความ”',
    unknownChat: 'เรายังไม่รู้จักบัตรของคุณ เปิดบัตรในแอปแล้วกด “รับข้อความจากร้าน”',
    stopped: (venues) =>
      `หยุดแชทแล้ว: ${venues} จะไม่มีข้อความส่วนตัวอีก หากคุณเขียนมา แชทจะเปิดอีกครั้ง`,
    nothingToStop: 'ไม่มีแชทที่เปิดอยู่',
  },
}

export const dialogTexts = (locale: string): Texts => TEXTS[langOf(locale)]
