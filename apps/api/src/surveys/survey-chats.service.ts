import { Injectable } from '@nestjs/common'
import { z } from 'zod'

import { PrismaService } from '../core/prisma.service'
import type { Prisma, SurveyChat } from '../generated/prisma/client'
import { asGuest, asTenant, currentCard, type Tx } from './survey-places'

/**
 * Что из опроса у гостя на экране в Telegram: под каким сообщением кнопки, что отмечено, на
 * какие просьбы ждём ответ словами. docs/02, раздел 5.22.
 *
 * ЭТО ЭКРАН, А НЕ ОТВЕТ. Строка пропала или отстала — ответы целы: место в опросе хранит
 * `SurveyResponse`, а сообщение перерисуется при следующем нажатии.
 */

export type ChatSlot = 'LIVE' | 'TEST'
/**
 * Общий бот; свой бот заведения назван номером заведения: номера сообщений у каждого свои.
 * У нового общего бота к имени добавлен его номер (identity/shared-bots.ts).
 */
export const SHARED_BOT = 'TELEGRAM'

/** Чей экран: гость, опрос и заведение, от имени которого он пришёл. */
export interface ChatKey {
  readonly surveyId: string
  readonly guestId: string
  readonly tenantId: string
  readonly slot: ChatSlot
  readonly bot: string
}

const Prompts = z.record(z.string(), z.number().int())

/** Вопрос, на который просили ответить этим сообщением. null — такого не просили. */
const promptOf = (chat: SurveyChat, messageId: number): number | null =>
  Prompts.parse(chat.prompts)[String(messageId)] ?? null

@Injectable()
export class SurveyChatsService {
  constructor(private readonly prisma: PrismaService) {}

  async find(guestId: string, surveyId: string, slot: ChatSlot): Promise<SurveyChat | null> {
    return this.prisma.$transaction(async (tx) => {
      const card = await currentCard(tx, guestId)
      return tx.surveyChat.findUnique({
        where: { surveyId_guestId_slot: { surveyId, guestId: card, slot } },
      })
    })
  }

  /**
   * Ответил ли гость этим сообщением на вопрос. Ищем и под самим вопросом: жест «Ответить»
   * на него — тоже ответ, если вопрос ждёт слов (это решает вызывающий).
   */
  async asked(
    guestIds: readonly string[],
    bot: string,
    messageId: number,
  ): Promise<{ chat: SurveyChat; position: number; prompted: boolean } | null> {
    return this.prisma.$transaction(async (tx) => {
      for (const guestId of guestIds) {
        const card = await currentCard(tx, guestId)
        const chats = await tx.surveyChat.findMany({ where: { guestId: card, bot } })
        for (const chat of chats) {
          const prompt = promptOf(chat, messageId)
          if (prompt !== null || chat.messageId === messageId) {
            return { chat, position: prompt ?? chat.position, prompted: prompt !== null }
          }
        }
      }
      return null
    })
  }

  /** Сообщение с вопросом `position` теперь на экране. Отметки прежнего вопроса снимаются. */
  async shown(
    key: ChatKey,
    screen: {
      readonly messageId: number | null
      readonly position: number
      readonly withoutGift?: true
    },
  ): Promise<void> {
    await this.change(key, (chat) => ({
      bot: key.bot,
      position: screen.position,
      ...(screen.messageId === null ? {} : { messageId: screen.messageId }),
      ...(screen.withoutGift === undefined ? {} : { withoutGift: true }),
      ...(chat.position === screen.position ? {} : { marks: [] }),
    }))
  }

  /** Попросили ответить словами. */
  async prompted(key: ChatKey, messageId: number, position: number): Promise<void> {
    await this.change(key, (chat) => ({
      bot: key.bot,
      prompts: { ...Prompts.parse(chat.prompts), [String(messageId)]: position },
    }))
  }

  async replied(key: ChatKey, messageId: number): Promise<void> {
    await this.change(key, () => ({ lastReplyId: messageId }))
  }

  /** Отметить или снять вариант. Кнопка несёт желаемое состояние: повтор ничего не меняет. */
  async mark(key: ChatKey, position: number, option: number, on: boolean): Promise<number[]> {
    const chat = await this.change(key, (row) => {
      const others = (row.position === position ? row.marks : []).filter((id) => id !== option)
      return { bot: key.bot, position, marks: on ? [...others, option] : others }
    })
    return chat.marks
  }

  /** Проба начинается заново: прежние отметки и просьбы ни к чему. */
  async restart(key: ChatKey): Promise<void> {
    await this.change(key, () => ({
      bot: key.bot,
      messageId: null,
      prompts: {},
      lastReplyId: null,
      position: 0,
      marks: [],
      withoutGift: false,
    }))
  }

  /** Проба: следующий вопрос. false — отвечают не на текущий. */
  async advance(key: ChatKey, position: number): Promise<boolean> {
    const { count } = await this.prisma.forTenant(key.tenantId, (tx) =>
      tx.surveyChat.updateMany({
        where: { surveyId: key.surveyId, guestId: key.guestId, slot: key.slot, position },
        data: { position: position + 1, marks: [] },
      }),
    )
    return count === 1
  }

  /**
   * Изменить строку под замком; нет её — завести. Заведение берём у существующей строки:
   * после слияния карт оно бывает не тем, от имени которого гость приглашён.
   */
  private async change(
    { surveyId, guestId, tenantId, slot, bot }: ChatKey,
    next: (chat: SurveyChat) => Prisma.SurveyChatUncheckedUpdateInput,
  ): Promise<SurveyChat> {
    return this.prisma.$transaction(async (tx) => {
      const where = { surveyId_guestId_slot: { surveyId, guestId, slot } }
      await asGuest(tx, guestId)
      const known = await tx.surveyChat.findUnique({ where, select: { tenantId: true } })
      await asTenant(tx, known?.tenantId ?? tenantId)
      if (known === null) {
        await tx.surveyChat.createMany({
          data: { surveyId, guestId, tenantId, slot, bot },
          skipDuplicates: true,
        })
      }
      await lock(tx, surveyId, guestId, slot)
      const chat = await tx.surveyChat.findUniqueOrThrow({ where })
      return tx.surveyChat.update({ where: { id: chat.id }, data: next(chat) })
    })
  }
}

const lock = async (tx: Tx, surveyId: string, guestId: string, slot: ChatSlot): Promise<void> => {
  await tx.$executeRaw`
    SELECT 1 FROM "SurveyChat"
    WHERE "surveyId" = ${surveyId} AND "guestId" = ${guestId} AND "slot" = ${slot} FOR UPDATE
  `
}
