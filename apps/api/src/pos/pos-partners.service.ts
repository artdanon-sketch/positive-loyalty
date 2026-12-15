import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { encodeTelegramStart, HUMAN_CODE_LENGTH, pctToBp } from '@positive/contracts'
import type { PosPartnerSummary, PutPartnerInput, PutPartnerResult } from '@positive/contracts'

import { getEnv } from '../common/config/env'
import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService } from '../core/audit.service'
import { partnerPhoneHash, PartnerService } from '../core/partner.service'
import { PrismaService } from '../core/prisma.service'
import { isUniqueViolation, randomCode } from '../core/random-code'
import { TelegramBotService } from '../identity/telegram-bot.service'

import { claimTokenHash } from '../core/partner-claim'

/** Длина одноразового приглашения: 31^24 — перебором не угадать. */
const CLAIM_TOKEN_LENGTH = 24

/** Попыток выдать уникальный код источника. */
const CODE_ATTEMPTS = 5

const channelName = (name: string, promoCode: string): string =>
  `Блогер ${promoCode} · ${name}`.slice(0, 80)

/**
 * Блогеры со стороны кассы POSitive: завести/обновить и сводка для POSik.
 * docs/02, раздел 3.11 · контракт POSitive ↔ Loyalty v1, маршруты 1 и 4.
 *
 * PUT ИДЕМПОТЕНТЕН ПО (заведение, промокод): первый создаёт блогера и его личный
 * источник, следующие правят имя, ставку и выключатель. Источник блогера — обычный
 * AcquisitionChannel: ссылка и QR работают тем же путём вступления, что табличка
 * на столе, и гость, вступивший по ним, — гость блогера.
 *
 * ВЫКЛЮЧЕННЫЙ БЛОГЕР — выключенный источник: по его ссылке новые гости не
 * вступают, а привязанные считаются до конца `months` (контракт, решение Loyalty).
 *
 * ПРИВЯЗКА К УЧАСТИЮ БЛОГЕРА — одноразовой ссылкой `claimUrl` (с 15.12 у новых
 * гостей нет телефона: вход через Telegram и Google). Телефон — запасной путь:
 * гость с этим номером уже в заведении — привязываем сразу.
 */
@Injectable()
export class PosPartnersService {
  private readonly logger = new Logger(PosPartnersService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly partners: PartnerService,
    private readonly audit: AuditService,
    private readonly bot: TelegramBotService,
  ) {}

  async put(promoCode: string, input: PutPartnerInput): Promise<PutPartnerResult> {
    const { tenantId, actorId, requestId } = TenantContext.getOrThrow()
    const phoneHash =
      input.phone === null || input.phone === undefined
        ? null
        : partnerPhoneHash(tenantId, input.phone)

    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      try {
        const saved = await this.save(tenantId, promoCode, input, phoneHash)

        await this.audit.write({
          action: 'PARTNER_SAVED',
          actorType: 'SYSTEM',
          actorId,
          tenantId,
          entityType: 'Partner',
          entityId: saved.id,
          newValue: {
            promoCode,
            name: input.name,
            reward: input.reward,
            holdDays: input.holdDays,
            isActive: input.isActive,
            created: saved.created,
          },
          reason: 'Блогер из POSitive',
          requestId,
        })

        const links = await this.links(tenantId, saved.channelCode)

        return {
          partnerId: saved.id,
          channelCode: saved.channelCode,
          ...links,
          ...(saved.claimToken === null
            ? {}
            : { claimUrl: this.claimUrl(tenantId, saved.claimToken) }),
        }
      } catch (error) {
        // Совпал код источника или два первых PUT одновременно — следующий круг
        // найдёт уже созданного блогера или выдаст другой код.
        if (error instanceof ConflictException || !isUniqueViolation(error)) {
          throw error
        }
      }
    }

    throw new Error('Не удалось выдать уникальный код источника блогера')
  }

  async summary(promoCode: string): Promise<PosPartnerSummary> {
    const { tenantId } = TenantContext.getOrThrow()

    const partner = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.partner.findFirst({
        where: { tenantId, promoCode },
        select: { id: true, channel: { select: { code: true } } },
      }),
    )

    if (partner === null) {
      throw new NotFoundException({
        error: { code: 'PARTNER_NOT_FOUND', message: 'Блогера с таким промокодом нет' },
      })
    }

    const totals = (await this.partners.totals(tenantId, [partner.id])).get(partner.id)

    if (totals === undefined) {
      throw new Error('Итоги блогера не посчитались — это ошибка логики')
    }

    return { ...totals, ...(await this.links(tenantId, partner.channel.code)) }
  }

  private async save(
    tenantId: string,
    promoCode: string,
    input: PutPartnerInput,
    phoneHash: string | null,
  ): Promise<{ id: string; channelCode: string; created: boolean; claimToken: string | null }> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      if (phoneHash !== null) {
        const taken = await tx.partner.findFirst({
          where: { tenantId, phoneHash, promoCode: { not: promoCode } },
          select: { id: true },
        })

        if (taken !== null) {
          throw new ConflictException({
            error: {
              code: 'phone_taken_by_partner',
              message: 'Этот телефон уже у блогера с другим промокодом',
            },
          })
        }
      }

      const terms = {
        name: input.name,
        pctBp: pctToBp(input.reward.pct),
        firstOrderFixed: input.reward.firstOrderFixed,
        months: input.reward.months,
        cap: input.reward.cap,
        payout: input.reward.payout === 'points' ? ('POINTS' as const) : ('MONEY' as const),
        holdDays: input.holdDays,
        isActive: input.isActive,
      }

      const existing = await tx.partner.findFirst({
        where: { tenantId, promoCode },
        select: {
          id: true,
          membershipId: true,
          phoneHash: true,
          claimTokenHash: true,
          channelId: true,
          channel: { select: { code: true } },
        },
      })

      const membershipId =
        (existing?.membershipId ?? null) === null &&
        input.phone !== null &&
        input.phone !== undefined
          ? await this.memberByPhone(tx, tenantId, input.phone)
          : (existing?.membershipId ?? null)

      // Приглашение выпускается один раз и только пока блогер не привязан.
      const claimToken =
        membershipId === null && (existing?.claimTokenHash ?? null) === null
          ? randomCode(CLAIM_TOKEN_LENGTH)
          : null

      if (existing !== null) {
        await tx.partner.update({
          where: { id: existing.id },
          data: {
            ...terms,
            // Повтор без телефона прежний номер не стирает.
            ...(phoneHash === null ? {} : { phoneHash }),
            membershipId,
            ...(claimToken === null ? {} : { claimTokenHash: claimTokenHash(claimToken) }),
          },
        })
        await tx.acquisitionChannel.update({
          where: { id: existing.channelId },
          data: { name: channelName(input.name, promoCode), isActive: input.isActive },
        })

        return {
          id: existing.id,
          channelCode: existing.channel.code,
          created: false,
          claimToken,
        }
      }

      const channel = await tx.acquisitionChannel.create({
        data: {
          tenantId,
          name: channelName(input.name, promoCode),
          code: randomCode(HUMAN_CODE_LENGTH),
          isActive: input.isActive,
        },
        select: { id: true, code: true },
      })

      const partner = await tx.partner.create({
        data: {
          tenantId,
          promoCode,
          ...terms,
          phoneHash,
          membershipId,
          channelId: channel.id,
          claimTokenHash: claimToken === null ? null : claimTokenHash(claimToken),
        },
        select: { id: true },
      })

      return { id: partner.id, channelCode: channel.code, created: true, claimToken }
    })
  }

  /** Гость с этим номером уже участник и ещё не блогер — его участие. */
  private async memberByPhone(
    tx: Parameters<Parameters<PrismaService['forTenant']>[1]>[0],
    tenantId: string,
    phone: string,
  ): Promise<string | null> {
    const membership = await tx.membership.findFirst({
      where: { tenantId, guest: { phoneE164: phone }, partner: { is: null } },
      select: { id: true },
    })
    return membership?.id ?? null
  }

  private async links(
    tenantId: string,
    code: string,
  ): Promise<{ joinUrl: string; tgUrl: string | null }> {
    const base = getEnv().guestAppUrl
    const joinUrl =
      base === ''
        ? ''
        : `${base}/?venue=${encodeURIComponent(tenantId)}&src=${encodeURIComponent(code)}`

    if (!this.bot.enabled) {
      return { joinUrl, tgUrl: null }
    }

    try {
      const bot = await this.bot.username()
      return {
        joinUrl,
        tgUrl: `https://t.me/${bot}?startapp=${encodeTelegramStart({ kind: 'channel', tenantId, code })}`,
      }
    } catch (error) {
      this.logger.warn(
        `Имя бота не получено: ${error instanceof Error ? error.message : 'неизвестно'}`,
      )
      return { joinUrl, tgUrl: null }
    }
  }

  private claimUrl(tenantId: string, token: string): string {
    const base = getEnv().guestAppUrl
    return `${base}/?venue=${encodeURIComponent(tenantId)}&partner=${token}`
  }
}
