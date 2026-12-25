import { z } from 'zod'

import { GuestMessageKind } from './guest-message.js'

/**
 * Переписка заведения с одним гостем. docs/02, разделы 2.10.1 и 5.15.1.
 *
 * ОДНА ПЕРЕПИСКА НА ПАРУ «ЗАВЕДЕНИЕ + ГОСТЬ», и «Жалобы и предложения» — внутри неё:
 * обращение гостя — такое же сообщение, только с пометкой вида. Второй вкладки с теми же
 * людьми владельцу не нужно.
 *
 * ТЕКСТ КАК ТЕКСТ: ни разметки, ни вложений. Показывают и пересылают его дословно.
 */

export const DIALOG_TEXT_MAX = 1000

/** Переписок в списке бэк-офиса за раз. */
export const ADMIN_DIALOGS_PAGE = 20

/** Сообщений за раз: и у команды, и у гостя. */
export const DIALOG_MESSAGES_PAGE = 30

/**
 * Сколько сообщений подряд заведение может отправить гостю за сутки, пока он не ответил.
 * Пять вопросов без ответа — это уже не разговор, а рассылка одному человеку.
 */
export const DIALOG_TEAM_UNANSWERED_MAX = 5

/** Сколько сообщений гость может отправить одному заведению за десять минут. */
export const DIALOG_GUEST_BURST_MAX = 10

const Count = z.number().int().nonnegative()

export const DialogAuthor = z.enum(['GUEST', 'TEAM'])
export type DialogAuthor = z.infer<typeof DialogAuthor>

const Text = z
  .string()
  .trim()
  .min(1, 'Напишите сообщение')
  .max(DIALOG_TEXT_MAX, `Не длиннее ${String(DIALOG_TEXT_MAX)} знаков`)

/** Прочитано до этого сообщения включительно: пришедшее позже остаётся непрочитанным. */
export const ReadDialogInput = z.object({ upTo: z.uuid() }).strict()
export type ReadDialogInput = z.infer<typeof ReadDialogInput>

/** Страница истории: сообщения старше указанного. */
export const DialogMessagesQuery = z.object({ before: z.uuid().optional() }).strict()
export type DialogMessagesQuery = z.infer<typeof DialogMessagesQuery>

export const DialogDone = z.object({ ok: z.literal(true) }).strict()
export type DialogDone = z.infer<typeof DialogDone>

// ─── Бэк-офис ────────────────────────────────────────────────────────────────

/** waiting — последнее слово за гостем; остальные два — переписки с такими обращениями. */
export const AdminDialogsFilter = z.enum(['waiting', 'complaints', 'suggestions'])
export type AdminDialogsFilter = z.infer<typeof AdminDialogsFilter>

export const AdminDialogsQuery = z
  .object({
    filter: AdminDialogsFilter.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(ADMIN_DIALOGS_PAGE),
    offset: z.coerce.number().int().nonnegative().default(0),
  })
  .strict()
export type AdminDialogsQuery = z.infer<typeof AdminDialogsQuery>

export const AdminDialogGuest = z
  .object({
    guestId: z.uuid(),
    /** Участие в этом заведении — по нему открывается карточка. null — гость вышел. */
    membershipId: z.uuid().nullable(),
    displayName: z.string().nullable(),
    /** Целиком у владельца, маскированный у менеджера. */
    phone: z.string().nullable(),
  })
  .strict()
export type AdminDialogGuest = z.infer<typeof AdminDialogGuest>

export const AdminDialogItem = z
  .object({
    guest: AdminDialogGuest,
    lastText: z.string(),
    lastAuthor: DialogAuthor,
    /** Последнее сообщение — жалоба или предложение; null — обычное. */
    lastKind: GuestMessageKind.nullable(),
    lastMessageAt: z.iso.datetime(),
    unread: Count,
    stopped: z.boolean(),
  })
  .strict()
export type AdminDialogItem = z.infer<typeof AdminDialogItem>

export const AdminDialogsList = z
  .object({
    total: Count,
    /** Ждут ответа — по всему заведению, а не по фильтру: фильтр не должен прятать работу. */
    waiting: Count,
    items: z.array(AdminDialogItem),
  })
  .strict()
export type AdminDialogsList = z.infer<typeof AdminDialogsList>

/** Сколько переписок с непрочитанным — для счётчика в меню. */
export const AdminDialogsUnread = z.object({ unread: Count }).strict()
export type AdminDialogsUnread = z.infer<typeof AdminDialogsUnread>

/**
 * Куда уйдёт сообщение — до отправки, а не после.
 * refusal: STOPPED — гость остановил переписку; LEFT — он больше не участник заведения;
 * NO_APP — гость ни разу не входил в приложение, показать ему сообщение негде.
 */
export const DialogRefusal = z.enum(['STOPPED', 'LEFT', 'NO_APP'])
export type DialogRefusal = z.infer<typeof DialogRefusal>

export const DialogReach = z
  .object({
    refusal: DialogRefusal.nullable(),
    /** READY — дойдёт; BLOCKED — гость заблокировал бота; NONE — Telegram не привязан. */
    telegram: z.enum(['READY', 'BLOCKED', 'NONE']),
    /** Включены ли у гостя уведомления приложения. */
    push: z.boolean(),
  })
  .strict()
export type DialogReach = z.infer<typeof DialogReach>

/**
 * Что стало с сообщением заведения.
 * IN_APP — уведомить было некуда, сообщение ждёт гостя в приложении.
 */
export const DialogDelivery = z.enum(['PENDING', 'SENT', 'IN_APP', 'FAILED'])
export type DialogDelivery = z.infer<typeof DialogDelivery>

export const DialogChannel = z.enum(['TELEGRAM', 'PUSH'])
export type DialogChannel = z.infer<typeof DialogChannel>

export const DialogFailure = z.enum(['BOT_BLOCKED', 'ERROR'])
export type DialogFailure = z.infer<typeof DialogFailure>

export const AdminDialogMessage = z
  .object({
    id: z.uuid(),
    author: DialogAuthor,
    /** Кто из команды написал. null — гость или сотрудник, которого уже нет. */
    staffName: z.string().nullable(),
    text: z.string(),
    kind: GuestMessageKind.nullable(),
    /** null — писал гость. */
    delivery: DialogDelivery.nullable(),
    channels: z.array(DialogChannel),
    failure: DialogFailure.nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict()
export type AdminDialogMessage = z.infer<typeof AdminDialogMessage>

export const AdminDialogThread = z
  .object({
    guest: AdminDialogGuest,
    reach: DialogReach,
    /** По порядку: старые сверху. */
    messages: z.array(AdminDialogMessage),
    hasMore: z.boolean(),
  })
  .strict()
export type AdminDialogThread = z.infer<typeof AdminDialogThread>

export const SendDialogMessageInput = z.object({ text: Text }).strict()
export type SendDialogMessageInput = z.infer<typeof SendDialogMessageInput>

// ─── Гость ───────────────────────────────────────────────────────────────────

export const GuestDialogItem = z
  .object({
    tenantId: z.uuid(),
    venue: z.string(),
    lastText: z.string(),
    lastAuthor: DialogAuthor,
    lastMessageAt: z.iso.datetime(),
    unread: Count,
  })
  .strict()
export type GuestDialogItem = z.infer<typeof GuestDialogItem>

export const GuestDialogs = z.object({ items: z.array(GuestDialogItem) }).strict()
export type GuestDialogs = z.infer<typeof GuestDialogs>

export const GuestDialogMessageView = z
  .object({
    id: z.uuid(),
    author: DialogAuthor,
    text: z.string(),
    kind: GuestMessageKind.nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict()
export type GuestDialogMessageView = z.infer<typeof GuestDialogMessageView>

export const GuestDialogThread = z
  .object({
    tenantId: z.uuid(),
    venue: z.string(),
    /** Гость остановил переписку: заведение ему не пишет. */
    stopped: z.boolean(),
    messages: z.array(GuestDialogMessageView),
    hasMore: z.boolean(),
  })
  .strict()
export type GuestDialogThread = z.infer<typeof GuestDialogThread>

export const SendGuestDialogMessageInput = z
  .object({
    text: Text,
    /** Ключ нажатия: повтор с тем же ключом не заводит второе сообщение. */
    key: z.uuid(),
  })
  .strict()
export type SendGuestDialogMessageInput = z.infer<typeof SendGuestDialogMessageInput>

export const StopDialogInput = z.object({ stopped: z.boolean() }).strict()
export type StopDialogInput = z.infer<typeof StopDialogInput>
