import { Injectable, Logger } from '@nestjs/common'
import {
  DialogDelivery,
  DialogFailure,
  giftCardPrefix,
  giftStartPrefix,
  normalizeTelegramUsername,
} from '@positive/contracts'
import type {
  FindPromoRecipientResult,
  PromoInviteLink,
  SendPromoMessageInput,
  SendPromoMessageResult,
} from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { PrismaService } from '../core/prisma.service'
import { promoGuestOf } from '../core/promo-guest'

import { DialogService } from './dialog.service'
import { TelegramBotService } from './telegram-bot.service'
import { TelegramUsernameService } from './telegram-username.service'
import type { TelegramPerson } from './telegram-api'

/** Один ник у нескольких строк — след прежних хозяев; больше пяти не бывает. */
const CANDIDATES_MAX = 5

/**
 * Кому владелец дарит промокод: найти гостя по нику и написать ему. docs/02, раздел 3.12.
 *
 * НИКУ НЕ ВЕРИМ. По нему находим строку, а решает Telegram: чей ник сейчас у этого
 * числового id. Не тот или никакого — «не найден»: подарок, ушедший новому хозяину
 * ника, обратно не забрать.
 *
 * ТОЛЬКО ГОСТИ ЭТОГО ЗАВЕДЕНИЯ. Гостю чужой сети отвечаем так же, как выдуманному нику, и
 * Telegram о нём не спрашиваем: иначе по нику узнавали бы, кто ходит к соседям.
 */
@Injectable()
export class PromoRecipientService {
  private readonly logger = new Logger(PromoRecipientService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotService,
    private readonly usernames: TelegramUsernameService,
    private readonly dialogs: DialogService,
  ) {}

  async find(tenantId: string, raw: string): Promise<FindPromoRecipientResult> {
    const username = normalizeTelegramUsername(raw)
    if (username === null) {
      return { state: 'not_found' }
    }

    const rows = await this.prisma.guestIdentity.findMany({
      where: { provider: 'TELEGRAM', username },
      orderBy: { usernameAt: 'desc' },
      take: CANDIDATES_MAX,
      select: { guestId: true, externalId: true },
    })

    for (const row of rows) {
      const guestId = await this.memberOf(tenantId, row.guestId)
      if (guestId === null) {
        continue
      }

      const person = await this.ask(row.externalId)
      if (person === 'unknown') {
        return { state: 'unverified' }
      }
      if (person === null) {
        continue
      }

      const current = person.username === null ? null : normalizeTelegramUsername(person.username)
      if (current !== username) {
        await this.usernames.remember(row.externalId, person.username)
        continue
      }

      return this.describe(tenantId, guestId, row.externalId, person)
    }

    return { state: 'not_found' }
  }

  async inviteLink(tenantId: string): Promise<PromoInviteLink> {
    const bot = await this.bot.usernameOrNull()
    if (bot !== null) {
      return { prefix: `https://t.me/${bot}?start=${giftStartPrefix(tenantId)}` }
    }

    const app = getEnv().guestAppUrl
    return { prefix: app === '' ? null : giftCardPrefix(app, tenantId) }
  }

  async send(tenantId: string, input: SendPromoMessageInput): Promise<SendPromoMessageResult> {
    const sent = await this.dialogs.send({
      tenantId,
      guestId: input.guestId,
      staffId: null,
      text: input.text,
      dedupeKey: `promo:${input.promoId}:${String(input.attempt)}`,
      answers: null,
      opens: 'promo-codes',
    })
    if (sent.refusal !== null) {
      return { ok: false, refusal: sent.refusal }
    }

    const { delivery, failure } = await this.prisma.forTenant(tenantId, (tx) =>
      tx.guestDialogMessage.findFirstOrThrow({
        where: { id: sent.messageId, tenantId },
        select: { delivery: true, failure: true },
      }),
    )
    return {
      ok: true,
      repeated: sent.repeated,
      delivery: DialogDelivery.catch('PENDING').parse(delivery),
      failure: DialogFailure.nullable().catch('ERROR').parse(failure),
    }
  }

  private async describe(
    tenantId: string,
    guestId: string,
    telegramId: string,
    person: TelegramPerson,
  ): Promise<FindPromoRecipientResult> {
    const [guest, reach, card] = await Promise.all([
      promoGuestOf(this.prisma, guestId, tenantId),
      this.prisma.forTenant(tenantId, (tx) => this.dialogs.reach(tx, tenantId, guestId)),
      this.prisma.forGuest(guestId, (tx) =>
        tx.guest.findFirst({ where: { id: guestId }, select: { displayName: true } }),
      ),
    ])
    if (reach === null) {
      return { state: 'not_found' }
    }

    return {
      state: 'found',
      recipient: {
        guestId,
        displayName: card?.displayName ?? person.displayName,
        telegramId,
        guest,
        reach,
      },
    }
  }

  /** Гость заведения; карта, влитая в другую, — та, в которую влита. null — здесь не бывал. */
  private async memberOf(tenantId: string, guestId: string): Promise<string | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const own = await tx.membership.findFirst({
        where: { tenantId, guestId },
        select: { mergedIntoId: true },
      })
      if (own?.mergedIntoId == null) {
        return own === null ? null : guestId
      }
      const main = await tx.membership.findFirst({
        where: { id: own.mergedIntoId, tenantId },
        select: { guestId: true },
      })
      return main?.guestId ?? null
    })
  }

  private async ask(telegramId: string): Promise<TelegramPerson | null | 'unknown'> {
    if (!this.bot.enabled) {
      return 'unknown'
    }
    try {
      return await this.bot.api.getPerson(telegramId)
    } catch (error) {
      // Текст TelegramError безопасен: ни ключа, ни ника, ни id в нём нет.
      this.logger.warn(
        `Получатель промокода не сверен: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
      return 'unknown'
    }
  }
}
