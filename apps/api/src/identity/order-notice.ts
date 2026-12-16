import type { GuestOrderService, GuestOrderStatus } from '@positive/contracts'

/**
 * О чём написать гостю, когда сайт прислал новый снимок заказа, и какими словами.
 * docs/02, раздел 5.6.12. Чистые функции — без базы и сети.
 */

export type OrderNoticeKind =
  Exclude<GuestOrderStatus, 'NEW' | 'AWAIT_PAY'> | 'REPLY' | 'PAID' | 'CHAT'

/** Та часть заказа, от которой зависят новости. */
export interface OrderState {
  readonly status: GuestOrderStatus
  readonly needsReply: boolean
  readonly paid: boolean
  readonly staffMessageAt: Date | null
}

/**
 * Молчим о двух статусах: «новый» гость создал сам, а «ждём оплату» наступает,
 * когда он сам же выбрал способ.
 */
const SILENT: ReadonlySet<GuestOrderStatus> = new Set(['NEW', 'AWAIT_PAY'])
const FINISHED: ReadonlySet<GuestOrderStatus> = new Set(['DONE', 'CANCELLED'])

/** Первый снимок сравниваем с только что созданным заказом. */
export const FRESH_ORDER: OrderState = {
  status: 'NEW',
  needsReply: false,
  paid: false,
  staffMessageAt: null,
}

export function noticesFor(before: OrderState, after: OrderState): OrderNoticeKind[] {
  const kinds: OrderNoticeKind[] = []

  // Вопрос к гостю важнее статуса: пока он не ответит, кухня стоит.
  if (after.needsReply && !before.needsReply) {
    kinds.push('REPLY')
  } else if (after.status !== before.status && !SILENT.has(after.status)) {
    kinds.push(after.status as OrderNoticeKind)
  }

  // Наличные курьеру отмечают вместе с «доставлен» — второе сообщение лишнее.
  if (after.paid && !before.paid && !FINISHED.has(after.status)) {
    kinds.push('PAID')
  }

  if (
    after.staffMessageAt !== null &&
    (before.staffMessageAt === null || after.staffMessageAt > before.staffMessageAt)
  ) {
    kinds.push('CHAT')
  }

  return kinds
}

/** Пока новость ждала отправки, заказ ушёл дальше: «готовим» после «доставлен» не шлём. */
export function isStale(kind: OrderNoticeKind, now: OrderState): boolean {
  switch (kind) {
    case 'PAID':
      return FINISHED.has(now.status)
    case 'CHAT':
      return false
    case 'REPLY':
      return !now.needsReply
    default:
      return now.status !== kind
  }
}

type Lang = 'ru' | 'en' | 'th' | 'zh'
type Line = Readonly<Record<Lang, string>>

/** {n} — номер, {pm} — время готовки или пусто. */
const TEXT: Readonly<Record<Exclude<OrderNoticeKind, 'DONE'>, Line>> = {
  READ: {
    ru: '👀 Заказ №{n} получили и смотрим. Ответим через пару минут.',
    en: '👀 We have received order #{n} and are checking it. We will reply in a couple of minutes.',
    th: '👀 ได้รับออเดอร์ #{n} แล้ว กำลังตรวจสอบ จะตอบกลับในไม่กี่นาที',
    zh: '👀 已收到订单 #{n}，正在查看，几分钟内回复您。',
  },
  PICK_PAY: {
    ru: '✅ Заказ №{n} принят{pm}. Осталось выбрать способ оплаты.',
    en: '✅ Order #{n} is accepted{pm}. Please choose how to pay.',
    th: '✅ รับออเดอร์ #{n} แล้ว{pm} กรุณาเลือกวิธีชำระเงิน',
    zh: '✅ 订单 #{n} 已接受{pm}，请选择付款方式。',
  },
  CONFIRMED: {
    ru: '✅ Заказ №{n} подтверждён.',
    en: '✅ Order #{n} is confirmed.',
    th: '✅ ยืนยันออเดอร์ #{n} แล้ว',
    zh: '✅ 订单 #{n} 已确认。',
  },
  COOKING: {
    ru: '👨‍🍳 Готовим заказ №{n}{pm}.',
    en: '👨‍🍳 We are preparing order #{n}{pm}.',
    th: '👨‍🍳 กำลังเตรียมออเดอร์ #{n}{pm}',
    zh: '👨‍🍳 正在准备订单 #{n}{pm}。',
  },
  COURIER: {
    ru: '🛵 Курьер выехал с заказом №{n}.',
    en: '🛵 The courier is on the way with order #{n}.',
    th: '🛵 ไรเดอร์กำลังไปส่งออเดอร์ #{n}',
    zh: '🛵 骑手已带着订单 #{n} 出发。',
  },
  CANCELLED: {
    ru: '❌ Заказ №{n} отменён. Если это ошибка — напишите нам в чат заказа.',
    en: '❌ Order #{n} is cancelled. If this is a mistake, message us in the order chat.',
    th: '❌ ออเดอร์ #{n} ถูกยกเลิก หากผิดพลาด กรุณาทักแชทของออเดอร์',
    zh: '❌ 订单 #{n} 已取消。如有误，请在订单聊天中联系我们。',
  },
  REPLY: {
    ru: '✏️ По заказу №{n} нужен ваш ответ: чего-то нет в наличии. Откройте заказ и подтвердите замену.',
    en: '✏️ Order #{n} needs your reply: something is unavailable. Open the order and confirm the change.',
    th: '✏️ ออเดอร์ #{n} รอคำตอบจากคุณ มีรายการที่หมด กรุณาเปิดออเดอร์และยืนยัน',
    zh: '✏️ 订单 #{n} 需要您确认：有商品缺货，请打开订单确认更改。',
  },
  PAID: {
    ru: '💳 Оплата заказа №{n} получена. Спасибо!',
    en: '💳 Payment for order #{n} received. Thank you!',
    th: '💳 ได้รับชำระเงินออเดอร์ #{n} แล้ว ขอบคุณค่ะ',
    zh: '💳 已收到订单 #{n} 的付款，谢谢！',
  },
  CHAT: {
    ru: '💬 Вам ответили по заказу №{n}.',
    en: '💬 You have a reply about order #{n}.',
    th: '💬 มีข้อความตอบกลับเรื่องออเดอร์ #{n}',
    zh: '💬 订单 #{n} 有新回复。',
  },
}

const DONE_DELIVERED: Line = {
  ru: '🎉 Заказ №{n} доставлен. Приятного аппетита!',
  en: '🎉 Order #{n} has been delivered. Enjoy!',
  th: '🎉 ส่งออเดอร์ #{n} แล้ว ทานให้อร่อยนะคะ',
  zh: '🎉 订单 #{n} 已送达，祝您用餐愉快！',
}
const DONE_READY: Line = {
  ru: '🎉 Заказ №{n} готов. Ждём вас!',
  en: '🎉 Order #{n} is ready. See you soon!',
  th: '🎉 ออเดอร์ #{n} พร้อมแล้ว',
  zh: '🎉 订单 #{n} 已准备好，欢迎取餐！',
}

const MINUTES: Line = { ru: ', ~{m} мин', en: ', ~{m} min', th: ' ~{m} นาที', zh: '，约 {m} 分钟' }
const OPEN: Line = {
  ru: 'Мои заказы',
  en: 'My orders',
  th: 'ออเดอร์ของฉัน',
  zh: '我的订单',
}

const langOf = (locale: string): Lang => {
  const short = locale.slice(0, 2).toLowerCase()
  return short === 'en' || short === 'th' || short === 'zh' ? short : 'ru'
}

export function noticeText(
  kind: OrderNoticeKind,
  order: {
    readonly number: number
    readonly prepMinutes: number | null
    readonly service: GuestOrderService | null
  },
  locale: string,
): string {
  const lang = langOf(locale)
  const line =
    kind === 'DONE' ? (order.service === 'DELIVERY' ? DONE_DELIVERED : DONE_READY) : TEXT[kind]
  const minutes =
    order.prepMinutes === null ? '' : MINUTES[lang].replace('{m}', String(order.prepMinutes))
  return line[lang].replace('{n}', String(order.number)).replace('{pm}', minutes)
}

/** Подпись кнопки под сообщением в Telegram. */
export const openOrdersLabel = (locale: string): string => OPEN[langOf(locale)]
