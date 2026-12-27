import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import type {
  CommitResult,
  IssuedGrant,
  PosConfig,
  PosGuest,
  PosPromoGuest,
  ProgramConfig,
  RedeemRewardInput,
  RedeemRewardResult,
  RedeemRewardVoidResult,
  PosCashier,
  PosCatalog,
  PosRewards,
  PosRefundInput,
  PosRefundResult,
  PosVoidResult,
  PreviewResult,
  ReceiptRefType,
  RedeemGrantResult,
  ReversalReason,
  SaleKind,
  Tier,
} from '@positive/contracts'
import {
  isReceiptRef,
  offerTitle,
  parseProgramConfig,
  RECEIPT_REF_TYPES,
} from '@positive/contracts'
import { z } from 'zod'

import { verifyGuestQrToken } from '../common/tenant/access-token'
import { getEnv } from '../common/config/env'
import { AccessTokenInvalidError } from '../common/tenant/tenant.errors'
import { TenantContext } from '../common/tenant/tenant-context'
import { AlreadyReversedError, InsufficientBalanceError } from '../core/ledger.errors'
import { BirthdayService } from '../core/birthday.service'
import { LedgerService } from '../core/ledger.service'
import { readGiftAttempts } from '../core/first-purchase-gifts'
import { MembershipRulesService, welcomeKey } from '../core/membership-rules.service'
import { AuditService } from '../core/audit.service'
import { GuestCardCodeService } from '../core/guest-card-code.service'
import {
  GrantRedeemError,
  issueLimits,
  OfferGrantService,
  OfferSoldOutError,
  specialOf,
} from '../core/offer-grant.service'
import type { GrantView } from '../core/offer-grant.service'
import { PrismaService } from '../core/prisma.service'
import { activePointsIntent, spendPointsIntent } from '../core/points-intent'
import { membershipPoints, pointsOf } from '../core/points-network'
import { promoGuestOf } from '../core/promo-guest'
import { PartnerService } from '../core/partner.service'
import { ReferralSharesService } from '../core/referral-shares.service'
import type { Prisma } from '../generated/prisma/client'
import { loadOfferCandidates } from '../rules/offer-candidates'
import { evaluateOffers } from '../rules/rules-engine'
import type { RulesOutcome } from '../rules/rules-engine'
import { assertNotCountedByPos, posCountsReceipts } from './counted-by-pos'
import { CARD_CODE_NOT_FOUND, PHONE_NOT_FOUND } from './guest-lookup-messages'
import { checkout } from './checkout-math'
import { RECEIPT_LEG_TYPES, receiptKey, rewardKey } from './receipt-keys'

/**
 * Касса: найти гостя, посчитать, провести.
 * docs/02, раздел 3.
 *
 * АКЦИИ СЧИТАЕТ ДВИЖОК ПРАВИЛ (rules/rules-engine.ts): кэшбэк сверх базовой
 * ставки и промокод за чек. Предрасчёт запоминает применённые акции, проведение
 * выдаёт по ним промокоды, отмена чека аннулирует невостребованные.
 *
 * СКИДКА В САМОМ ЧЕКЕ — ТОЛЬКО РЕЖИМ ПРОГРАММЫ «СКИДКА ВМЕСТО БАЛЛОВ»
 * (checkout-math.ts). Скидочных акций и штампов в расчёте нет — их механик
 * ещё нет (Э1, Срез 5). Отложенный чек из
 * очереди планшета считается на момент отправки, а не продажи: акция «до 17:00»
 * для чека, пробитого в 16:50 и дошедшего в 17:10, не применится.
 */

/** docs/02, раздел 3.3: PREVIEW_EXPIRED — прошло больше десяти минут. */
const PREVIEW_TTL_MINUTES = 10

/** docs/02, раздел 3.5: окно отмены для кассира. Дальше — менеджер с комментарием. */
const VOID_WINDOW_MINUTES = 15

type Tx = Prisma.TransactionClient

const NO_OFFERS: RulesOutcome = { applied: [], skipped: [], earnDelta: 0 }

/**
 * Снимок применённых акций в предрасчёте. Пишет его только этот сервис, но
 * читается он через схему: колонка JSON не обещает формы, а промокод, выданный
 * по кривому снимку, — это подарок, которого никто не обещал.
 */
const StoredOffers = z.array(
  z
    .object({
      offerId: z.uuid(),
      title: z.string().nullable(),
      earnDelta: z.number().int(),
      grantValidityDays: z.number().int().positive().nullable(),
    })
    .strict(),
)

/** Ключ промокода за чек: заведение, чек, акция. Повтор проведения попадает в тот же ключ. */
const grantKeyPrefix = (tenantId: string, receiptId: string): string =>
  `pos:grant:${tenantId}:${receiptId}:`

/**
 * Сколько начисленного снять, когда вернули `refundedMoney` из `basis` денег чека.
 * Целочисленно (BigInt: сатанги × баллы не влезают в 2^53), к ближайшему,
 * не больше начисленного.
 */
/** Нарушение UNIQUE — Prisma или драйвер, как ловит его `StaffService`. */
const isUniqueViolation = (error: unknown): boolean => {
  const record = error as { code?: string; cause?: { code?: string } } | null
  return record?.code === 'P2002' || record?.code === '23505' || record?.cause?.code === '23505'
}

/**
 * Происхождение записи, сделанной кассиром или сервером кассы.
 *
 * Сервер кассы POSitive (`POS_LINK`) присылает пробитый чек — это `POS_SYNC`, а не
 * ручной ввод. Пока все чеки POSitive писались как `STAFF_MANUAL`, обзор владельца
 * советовал «вводится руками: 100 %» и посылал искать мошенничество, которого нет
 * (круг 1, В4). `STAFF_MANUAL` остаётся у кассы самой лояльности (`/pos`): там
 * сумму действительно вбивают руками.
 */
const cashOrigin = (actorId: string | null) => ({
  source:
    TenantContext.getOrThrow().role === 'POS_LINK'
      ? ('POS_SYNC' as const)
      : ('STAFF_MANUAL' as const),
  actorType: 'STAFF' as const,
  ...(actorId === null ? {} : { actorId }),
})

export const partOfEarned = (earned: number, basis: number, refundedMoney: number): number => {
  if (earned <= 0 || basis <= 0 || refundedMoney <= 0) return 0
  const money = BigInt(Math.min(refundedMoney, basis))
  const share = (2n * BigInt(earned) * money + BigInt(basis)) / (2n * BigInt(basis))
  return Math.min(earned, Number(share))
}

/** Вид записей чека: чек команды пишется своим, чтобы не попасть в отчёты и выплаты. */
const receiptRef = (preview: { teamTest: boolean }): ReceiptRefType =>
  preview.teamTest ? 'team_receipt' : 'receipt'

const tenantTimezone = async (tx: Tx, tenantId: string): Promise<string> => {
  const tenant = await tx.tenant.findFirst({ where: { id: tenantId }, select: { timezone: true } })
  return tenant?.timezone ?? 'Asia/Bangkok'
}

const guestMode = async (tx: Tx, guestId: string): Promise<'TOURIST' | 'RESIDENT'> => {
  const guest = await tx.guest.findFirst({ where: { id: guestId }, select: { mode: true } })
  return guest?.mode ?? 'TOURIST'
}

/**
 * Скидка проведённого чека. Отдельной колонки у предрасчёта нет, и она не нужна:
 * «к оплате» — это чек минус скидка минус баллы, значит скидка выводится обратно
 * без остатка. У чеков до режима скидки выходит ровно ноль.
 */
const discountOf = (preview: { amount: number; redeem: number; amountToPay: number }): number =>
  preview.amount - preview.redeem - preview.amountToPay

/** Статус на кассе: название и ставки, по которым считается этот чек. */
const tierBadge = (tier: Tier | null): PosGuest['tier'] =>
  tier === null
    ? null
    : { id: tier.id, name: tier.name, earnRate: tier.earnRate, redeemRate: tier.redeemRate }

@Injectable()
export class PosService {
  private readonly logger = new Logger(PosService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly grants: OfferGrantService,
    private readonly rules: MembershipRulesService,
    private readonly birthdays: BirthdayService,
    private readonly shares: ReferralSharesService,
    private readonly cardCodes: GuestCardCodeService,
    private readonly audit: AuditService,
    private readonly partners: PartnerService,
  ) {}

  /**
   * Теги гостя для экрана кассы. docs/03, раздел 4.
   *
   * ПУСТОЙ СПИСОК, ПОКА ВЛАДЕЛЕЦ НЕ РАЗРЕШИЛ. Теги заводятся для бэк-офиса,
   * и среди них бывают «жалобщик» и «не давать скидку»: экран кассы гость
   * читает через плечо, и такой тег стоит дороже, чем помогает.
   */
  private async tagsFor(
    tx: Tx,
    tenantId: string,
    membershipId: string,
    config: ProgramConfig,
  ): Promise<PosGuest['tags']> {
    if (!config.cashierRules.showGuestTags) {
      return []
    }

    const rows = await tx.guestTag.findMany({
      where: { tenantId, membershipId },
      orderBy: { createdAt: 'asc' },
      select: { tag: { select: { id: true, name: true, color: true } } },
    })

    return rows.map((row) => ({ id: row.tag.id, name: row.tag.name, color: row.tag.color }))
  }

  /**
   * Повесить гостю тег с кассы. docs/02, раздел 3.7.
   *
   * ТОЛЬКО ИЗ СПРАВОЧНИКА ЗАВЕДЕНИЯ: заводить новые теги отсюда нельзя, иначе
   * через месяц в справочнике будет «постоянный», «Постоянный!» и «пост».
   *
   * ПОВТОР — НЕ ОШИБКА: кассир нажал дважды, гость от этого не изменился.
   */
  async addTag(membershipId: string, tagId: string): Promise<PosGuest['tags']> {
    const { tenantId } = TenantContext.getOrThrow()
    const config = await this.loadConfig(tenantId)

    if (!config.cashierRules.showGuestTags || !config.cashierRules.allowTagging) {
      throw new ForbiddenException({
        error: { code: 'FORBIDDEN', message: 'Теги на кассе выключены в настройках' },
      })
    }

    return this.prisma.forTenant(tenantId, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { id: membershipId, tenantId },
        select: { id: true },
      })

      if (membership === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Гость не найден' },
        })
      }

      const tag = await tx.tag.findFirst({ where: { id: tagId, tenantId }, select: { id: true } })

      if (tag === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Такого тега нет в справочнике' },
        })
      }

      await tx.guestTag.upsert({
        where: { membershipId_tagId: { membershipId, tagId } },
        create: { tenantId, membershipId, tagId },
        update: {},
      })

      return this.tagsFor(tx, tenantId, membershipId, config)
    })
  }

  /**
   * Поиск гостя по телефону.
   *
   * ВАЖНОЕ СЛЕДСТВИЕ ИЗОЛЯЦИИ. Политика RLS показывает гостя только тому
   * заведению, где у него уже есть участие. Гость, который на этой кассе
   * впервые, отсюда НЕ виден — и это правильно: иначе по телефону перебиралась
   * бы клиентская база всего острова.
   *
   * Значит, оформление гостя, впервые пришедшего в это заведение, — отдельный
   * поток: гость регистрируется сам (OTP в гостевом приложении) и предъявляет
   * QR или шесть цифр под ним (`findGuestByCardCode`). Ручной поиск по телефону
   * работает для тех, кто уже участник, — отказ подсказывает кассиру про код.
   */
  async findGuestByPhone(phone: string): Promise<PosGuest> {
    const { tenantId } = TenantContext.getOrThrow()

    const config = await this.loadConfig(tenantId)

    if (!config.cashierRules.allowManualEntry) {
      // Запрет ручного ввода — антифрод-настройка: без неё кассир оформляет
      // гостей по чужим номерам и собирает награду за «новых» (docs/05, раздел 6.1).
      throw new BadRequestException({
        error: {
          code: 'MANUAL_ENTRY_DISABLED',
          message: 'Ручной ввод номера отключён в настройках программы',
        },
      })
    }

    const found = await this.memberWhere(tenantId, config, { guest: { phoneE164: phone } })

    if (found === null) {
      // 404 одинаково на «нет такого гостя» и «есть, но не ваш»: различие
      // превратило бы кассу в способ проверять чужую клиентскую базу.
      throw new NotFoundException({
        error: {
          code: 'NOT_FOUND',
          message: PHONE_NOT_FOUND,
        },
      })
    }

    return found
  }

  /**
   * Гость заказа с сайта: он пришёл из приложения, и сайт прислал кассе его участие. docs/02, раздел 3.1.
   *
   * Заказ бывает на два заведения, а участие — одного, поэтому `membership_here` сперва находит
   * участие ТОГО ЖЕ гостя здесь. Не участник — 404 и никакого оформления: карту в этом заведении
   * он не показывал. Запрет ручного ввода не действует: кассир ничего не набирал.
   */
  async findGuestByMembership(membershipId: string): Promise<PosGuest> {
    const { tenantId } = TenantContext.getOrThrow()
    const config = await this.loadConfig(tenantId)

    const [here] = await this.prisma.forTenant(
      tenantId,
      (tx) =>
        tx.$queryRaw<Array<{ membershipId: string }>>`
        SELECT "membershipId" FROM membership_here(${membershipId}::text)`,
    )
    const found =
      here === undefined
        ? null
        : await this.memberWhere(tenantId, config, { id: here.membershipId })

    if (found === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Гость заказа здесь ещё не участник' },
      })
    }
    return found
  }

  /** Чьи промокоды искать кассе POSitive после скана карты. Участие — только своё. */
  async promoGuest(membershipId: string): Promise<PosPromoGuest> {
    const { tenantId } = TenantContext.getOrThrow()
    const membership = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.membership.findFirst({ where: { id: membershipId, tenantId }, select: { guestId: true } }),
    )
    if (membership === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Гость здесь не участник' },
      })
    }
    return promoGuestOf(this.prisma, membership.guestId, tenantId)
  }

  /** Участник этого заведения — как его видит касса. null — такого здесь нет. */
  private memberWhere(
    tenantId: string,
    config: ProgramConfig,
    where: Prisma.MembershipWhereInput,
  ): Promise<PosGuest | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const row = await tx.membership.findFirst({
        where: { ...where, tenantId },
        include: { guest: true },
      })
      if (row === null) {
        return null
      }

      const { guest, ...membership } = row
      const { tier } = await this.rules.tierFor(tx, tenantId, config, membership)
      const tags = await this.tagsFor(tx, tenantId, membership.id, config)

      return {
        guestId: guest.id,
        membershipId: membership.id,
        displayName: guest.displayName,
        isNew: membership.visitsTotal === 0,
        mode: guest.mode,
        points: await pointsOf(tx, guest.id, membership.pointsBalance),
        visitsTotal: membership.visitsTotal,
        avgCheck:
          membership.visitsTotal > 0
            ? Math.round(membership.spentTotal / membership.visitsTotal)
            : null,
        isControlGroup: membership.isControlGroup,
        tier: tierBadge(tier),
        tags,
        pointsIntent: activePointsIntent(guest),
      }
    })
  }

  /**
   * Поиск гостя по токену с его экрана. docs/02, раздел 3.1.
   *
   * Токен вида guest-qr, живёт пять минут; подпись проверяется тем же
   * секретом, что и всё остальное. Гость, впервые пришедший в ЭТО заведение,
   * оформляется прямо здесь: участие создаётся при первом сканировании —
   * гость уже согласился, показав код. Ровно этот случай ручной поиск по
   * телефону закрыть не может: RLS показывает только своих.
   */
  async findGuestByQrToken(token: string): Promise<PosGuest> {
    const { tenantId } = TenantContext.getOrThrow()

    let guestId: string
    try {
      guestId = verifyGuestQrToken(token, getEnv().accessTokenSecret).guestId
    } catch (error) {
      if (!(error instanceof AccessTokenInvalidError)) {
        throw error
      }
      // Просрочен или подделан — для кассы это одно и то же: код не читается,
      // гость обновит экран. Различать причины наружу нельзя.
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Код не читается — попросите гостя обновить экран' },
      })
    }

    return (await this.enrollShownGuest(tenantId, guestId)).guest
  }

  /**
   * Поиск гостя по шести цифрам под QR (`GuestCardCodeService`) — тот же смысл,
   * что у QR: гость сам показал карту, значит согласен вступить. Для кассы без
   * 2D-сканера это единственный способ оформить нового гостя (круг 1, Б2).
   */
  async findGuestByCardCode(code: string): Promise<PosGuest> {
    const { tenantId, actorId, role, requestId } = TenantContext.getOrThrow()

    const lookup = this.cardCodes.resolve(tenantId, code)

    if (lookup.kind === 'limited') {
      throw new BadRequestException({
        error: {
          code: 'RATE_LIMITED',
          message: 'Слишком много неверных кодов. Подождите десять минут или отсканируйте QR.',
        },
      })
    }

    if (lookup.kind === 'missing') {
      throw new NotFoundException({
        error: {
          code: 'NOT_FOUND',
          message: CARD_CODE_NOT_FOUND,
        },
      })
    }

    const { guest: found, created } = await this.enrollShownGuest(tenantId, lookup.guestId)

    // Повторное «Найти» тем же кодом — не новая находка: в журнал не пишется. Кроме
    // случая, когда участие оформил именно повтор (первая попытка упала): иначе
    // находка пропала бы из журнала, а он — единственный способ увидеть перебор.
    if (lookup.repeat && !created) {
      return found
    }

    // Код — 20 бит; удачные находки в журнале — единственный способ увидеть перебор.
    await this.audit.write({
      action: 'GUEST_FOUND_BY_CARD_CODE',
      actorType: role === 'CASHIER' || role === 'MANAGER' || role === 'OWNER' ? role : 'SYSTEM',
      actorId,
      tenantId,
      entityType: 'Membership',
      entityId: found.membershipId,
      newValue: { guestId: found.guestId, isNew: found.isNew, via: role },
      requestId,
    })

    return found
  }

  /** Гость показал карту (QR или код): найти, при первом визите — оформить участие. */
  private async enrollShownGuest(
    tenantId: string,
    guestId: string,
  ): Promise<{ guest: PosGuest; created: boolean }> {
    const config = await this.loadConfig(tenantId)

    const found = await this.prisma.forTenant(tenantId, async (tx) => {
      const guest = await tx.guest.findFirst({ where: { id: guestId } })

      // Два «Найти» одним кодом одновременно (ревью круга 2, О1): оба не видят участия.
      // Обычный create второго упал бы на уникальности (guestId, tenantId) и отдал
      // кассе 500, а упавшая вставка ещё и отравила бы транзакцию. ON CONFLICT DO
      // NOTHING ждёт первую транзакцию и молча ничего не делает — второй читает её участие.
      const existing = await tx.membership.findFirst({ where: { guestId, tenantId } })
      const created =
        existing === null &&
        (
          await tx.membership.createMany({
            data: [{ guestId, tenantId, source: 'ORGANIC' }],
            skipDuplicates: true,
          })
        ).count === 1
      const membership =
        existing ?? (await tx.membership.findFirstOrThrow({ where: { guestId, tenantId } }))

      // Гость может быть ещё не виден тенантному контуру (участие создано
      // этой же транзакцией — политика Guest смотрит на участия). Читаем
      // повторно уже после создания участия.
      const visibleGuest = guest ?? (await tx.guest.findFirst({ where: { id: guestId } }))

      if (visibleGuest === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Гость не найден' },
        })
      }

      const { tier } = await this.rules.tierFor(tx, tenantId, config, membership)
      const tags = await this.tagsFor(tx, tenantId, membership.id, config)

      return { guest: visibleGuest, membership, tier, tags, created }
    })

    const { guest, membership, tier, tags, created } = found

    // Приветственные баллы «при вступлении» — после транзакции: журнал пишет своей
    // транзакцией и участия, созданного в чужой незавершённой, не увидел бы.
    // Условие «визитов ещё нет» и один ключ на участие делают вызов безопасным
    // на каждом сканировании.
    const welcomed = await this.rules.grantWelcome(tenantId, membership, config, 'JOIN')
    // И подарок ко дню рождения, если окно открыто: баланс после него — последний.
    const celebrated = await this.birthdays.grantDueAt(tenantId, guestId)

    return {
      created,
      guest: {
        guestId: guest.id,
        membershipId: membership.id,
        displayName: guest.displayName,
        isNew: membership.visitsTotal === 0,
        mode: guest.mode,
        points: celebrated ?? welcomed ?? (await this.readBalance(tenantId, membership.id)),
        visitsTotal: membership.visitsTotal,
        avgCheck:
          membership.visitsTotal > 0
            ? Math.round(membership.spentTotal / membership.visitsTotal)
            : null,
        isControlGroup: membership.isControlGroup,
        tier: tierBadge(tier),
        tags,
        pointsIntent: activePointsIntent(guest),
      },
    }
  }

  /**
   * Предрасчёт: что произойдёт, если чек провести.
   *
   * Ничего не меняет. Записывает намерение, по которому потом проводят коммит.
   */
  async preview(input: {
    membershipId: string
    amount: number
    redeemRequested: number
    receiptNumber?: string | undefined
    locationId?: string | undefined
    withoutDiscount?: boolean | undefined
    teamTest?: boolean | undefined
  }): Promise<PreviewResult> {
    const { tenantId, actorId, role } = TenantContext.getOrThrow()
    const teamTest = input.teamTest === true

    // Баллы с неоплаченной суммы: сумму до скидки и подтверждение знает только сервер кассы.
    // Списывать на таком чеке нечего — к оплате у него ноль.
    if (teamTest && (role !== 'POS_LINK' || input.redeemRequested > 0)) {
      throw new BadRequestException({
        error: {
          code: 'TEAM_TEST_NOT_ALLOWED',
          message: 'Чек команды проводит только касса и без списания баллов',
        },
      })
    }

    const config = await this.loadConfig(tenantId)

    if (config.cashierRules.requireReceiptNumber && input.receiptNumber === undefined) {
      throw new BadRequestException({
        error: {
          code: 'RECEIPT_REQUIRED',
          message: 'Введите номер чека — этого требуют настройки программы',
        },
      })
    }

    // Потолок — против суммы, вбитой кассиром руками. Сервер кассы присылает итог
    // пробитого чека, и банкет выше потолка иначе остался бы без баллов.
    const cap = config.cashierRules.maxManualAmount
    if (cap !== null && role !== 'POS_LINK' && input.amount > cap) {
      throw new BadRequestException({
        error: {
          code: 'AMOUNT_ABOVE_CAP',
          message: 'Сумма выше потолка для кассира — позовите менеджера',
        },
      })
    }

    return this.prisma.forTenant(tenantId, async (tx) => {
      await assertNotCountedByPos(tx, config, input)

      const membership = await tx.membership.findFirst({
        where: { id: input.membershipId, tenantId },
      })

      if (membership === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Участие не найдено' },
        })
      }

      // Статус гостя заменяет базовые ставки — и в скидке, и в потолке оплаты
      // баллами, и в начислении. Сама арифметика — в checkout-math.ts.
      const { rates } = await this.rules.tierFor(tx, tenantId, config, membership)
      // «Единая сеть»: баланс всей сети гостя (core/points-network.ts).
      const balance = await pointsOf(tx, membership.guestId, membership.pointsBalance)
      const { discount, maxRedeemable, redeem, amountToPay, basePoints } = checkout({
        amount: input.amount,
        redeemRequested: input.redeemRequested,
        balance,
        earnRate: rates.earnRate,
        redeemRate: rates.redeemRate,
        mode: config.mode,
        isControlGroup: membership.isControlGroup,
        withoutDiscount: input.withoutDiscount === true,
      })

      const now = new Date()
      // Акции команде не применяем: их промокоды — настоящие подарки, а лимиты — у гостей.
      const candidates = teamTest ? [] : await loadOfferCandidates(tx, tenantId, membership.guestId)
      const outcome =
        candidates.length === 0
          ? NO_OFFERS
          : evaluateOffers(candidates, {
              amount: input.amount,
              amountToPay,
              at: now,
              timezone: await tenantTimezone(tx, tenantId),
              guest: {
                isNew: membership.visitsTotal === 0,
                mode: await guestMode(tx, membership.guestId),
                lastVisitAt: membership.lastVisitAt,
                isControlGroup: membership.isControlGroup,
              },
            })

      // Контрольная группа не получает баллы — на этом держится доказательство
      // эффекта программы (docs/01, раздел 4.2). Списывать ей тоже нечего.
      //
      // Кэшбэк акций — сверху и в режиме скидки тоже: акцию «+5 % баллами»
      // владелец заводит нарочно, и режим её не отменяет.
      const pointsToEarn = membership.isControlGroup ? 0 : basePoints + outcome.earnDelta
      // Подарок за первую покупку — тем же правилом, что выдаст его проведение.
      const welcomeBonus = await this.rules.welcomeDue(
        tenantId,
        membership,
        config,
        'FIRST_PURCHASE',
      )

      const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MINUTES * 60_000)

      const created = await tx.transactionPreview.create({
        data: {
          tenantId,
          membershipId: membership.id,
          guestId: membership.guestId,
          amount: input.amount,
          redeemRequested: input.redeemRequested,
          redeem,
          pointsToEarn,
          amountToPay,
          balanceAtPreview: balance,
          receiptNumber: input.receiptNumber ?? null,
          locationId: input.locationId ?? null,
          staffId: actorId,
          teamTest,
          expiresAt,
          offers: outcome.applied.map((offer) => ({
            offerId: offer.offerId,
            title: offer.title,
            earnDelta: offer.earnDelta,
            grantValidityDays: offer.grantValidityDays,
          })),
        },
      })

      return {
        previewId: created.id,
        expiresAt: expiresAt.toISOString(),
        amount: input.amount,
        discount,
        maxRedeemable,
        redeem,
        amountToPay,
        pointsToEarn,
        welcomeBonus,
        balanceAtPreview: balance,
        appliedOffers: outcome.applied.map((offer) => ({
          offerId: offer.offerId,
          title: offer.title,
          earnDelta: offer.earnDelta,
          discountDelta: offer.discountDelta,
          grantAfterPayment: offer.grantAfterPayment,
        })),
        skippedOffers: outcome.skipped,
        ...(teamTest ? { teamGuestId: membership.guestId } : {}),
      }
    })
  }

  /**
   * Проведение чека.
   *
   * ИДЕМПОТЕНТНОСТЬ ДЕРЖИТСЯ НА `receiptId`, А НЕ НА ЗАГОЛОВКЕ. Заголовок
   * `Idempotency-Key` защищает от повтора HTTP-запроса, но касса, потерявшая
   * связь, часто шлёт повтор с НОВЫМ ключом — а чек тот же. Ключом в журнале
   * становится идентификатор чека: он один и тот же у любых повторов
   * (docs/01, раздел 4.4, пункт 4).
   *
   * ПОВТОР ПРОВЕРЯЕТСЯ ПЕРВЫМ, ДО ЕДИНОЙ ПРОВЕРКИ СОСТОЯНИЯ. Иначе выходит
   * так: касса потеряла связь уже после того, как сервер провёл чек, и шлёт
   * повтор. Баланс к этому моменту изменился — самим же этим чеком, — и
   * проверка `BALANCE_CHANGED` отвергала повтор с требованием пересчитать
   * предрасчёт. Кассир при госте пересчитывал уже начисленное. То же самое
   * с `PREVIEW_EXPIRED`: чек проведён, а повтор через одиннадцать минут
   * получал отказ по устаревшему предрасчёту.
   *
   * Общее правило, из которого это следует: путь повтора не имеет права
   * заново проверять состояние, которое изменил первый вызов. Железное
   * правило 3 (CLAUDE.md) требует вернуть ПЕРВЫЙ ОТВЕТ, а не пересогласовать
   * операцию заново.
   */
  async commit(input: {
    previewId: string
    receiptId: string
    paidBy?: string | undefined
    saleKindId?: string | undefined
    cashier?: PosCashier | undefined
  }): Promise<CommitResult> {
    const { tenantId } = TenantContext.getOrThrow()

    const alreadyCommitted = await this.findCommittedReceipt(tenantId, input.receiptId)

    if (alreadyCommitted !== null) {
      return alreadyCommitted
    }

    const actorId = await this.actorOf(tenantId, input.cashier)

    const preview = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.transactionPreview.findFirst({ where: { id: input.previewId, tenantId } }),
    )

    if (preview === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Предрасчёт не найден' },
      })
    }

    if (preview.expiresAt <= new Date()) {
      throw new BadRequestException({
        error: {
          code: 'PREVIEW_EXPIRED',
          message: 'Предрасчёт устарел — пересчитайте сумму',
        },
      })
    }

    await this.assertSaleKindBelongsHere(tenantId, input.saleKindId)

    // Баланс мог измениться: гость потратил баллы в соседнем заведении сети,
    // пока кассир пробивал чек. Списывать по устаревшему расчёту нельзя.
    const current = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.membership.findFirst({
        where: { id: preview.membershipId, tenantId },
        select: {
          id: true,
          guestId: true,
          pointsBalance: true,
          visitsTotal: true,
          isControlGroup: true,
          referredById: true,
        },
      }),
    )

    if (current === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Участие не найдено' },
      })
    }

    const balanceNow = await this.prisma.forTenant(tenantId, async (tx) =>
      pointsOf(tx, current.guestId, current.pointsBalance),
    )

    // Настройки — до первой записи в журнал: сбой их чтения посреди чека оставил бы
    // списание без начисления.
    const config = await this.loadConfig(tenantId)

    // До сверки баланса: иначе вместо «чек уже посчитан» кассир читал бы «баланс изменился».
    // Между предрасчётом и проведением чек могла посчитать касса
    // POSitive, а отложенный без связи чек — дойти, когда она уже всё начислила.
    await this.prisma.forTenant(tenantId, async (tx) => assertNotCountedByPos(tx, config, preview))

    if (balanceNow !== preview.balanceAtPreview) {
      throw new BadRequestException({
        error: {
          code: 'BALANCE_CHANGED',
          message: 'Баланс гостя изменился, пересчитайте предрасчёт',
          details: { expected: preview.balanceAtPreview, actual: balanceNow },
        },
      })
    }

    if (preview.redeem > 0 && (await this.grants.specialUsedIn(tenantId, input.receiptId))) {
      throw new BadRequestException({
        error: {
          code: 'POINTS_WITH_OFFER',
          message: 'В этом чеке спецпредложение — баллы с ним не списываются',
        },
      })
    }

    const refType = receiptRef(preview)
    const scope = { tenantId }
    const origin = {
      ...cashOrigin(actorId),
      ...(preview.locationId === null ? {} : { locationId: preview.locationId }),
    }

    let replayed = false
    let redeemed = 0
    // Идентификатором операции служит первая созданная строка журнала:
    // выдумывать отдельный uuid, которого нет ни в одной таблице, значит
    // отдать кассе ссылку в никуда.
    let transactionId: string | null = null

    if (preview.redeem > 0) {
      const result = await this.ledger.redeem(
        {
          membershipId: preview.membershipId,
          amount: preview.redeem,
          basisAmount: preview.amount,
          idempotencyKey: receiptKey(tenantId, 'redeem', input.receiptId),
          // Операции чека связываются номером чека — так задано в docs/01,
          // раздел 4.4: refType принимает receipt | offer_grant | referral | promo.
          // Отдельная сущность «транзакция» не нужна: чек и есть транзакция,
          // а отмена находит обе строки по одному refId.
          refType,
          refId: input.receiptId,
          ...(input.saleKindId === undefined ? {} : { saleKindId: input.saleKindId }),
          ...origin,
        },
        scope,
      )
      replayed = replayed || result.replayed
      redeemed = preview.redeem
      transactionId = result.entry.id
    }

    // Приветственные баллы за первую покупку — ДО начисления: снимок баланса в строке
    // начисления тогда уже включает подарок, и повтор чека вернёт тот же баланс,
    // что и первый ответ. Ключ подарка один на участие: «первый чек» после отмены
    // первого подарка не повторит.
    const welcomed = await this.rules.grantWelcome(tenantId, current, config, 'FIRST_PURCHASE')

    // Награда пригласившему — за первую покупку друга и тем же порядком: до начисления,
    // один ключ на участие друга (docs/05, раздел 6.2).
    // Чек команды другом не считается: ни награды, ни процентов, ни блогеру (владелец 16.12.2026).
    if (!preview.teamTest) {
      await this.rules.grantReferral(tenantId, current, config)
    }

    // Начисление пишется ВСЕГДА, даже нулевое. Ноль — это визит гостя из
    // контрольной группы: баллов не положено, но сам визит обязан попасть
    // в журнал, иначе группе не с чем сравнивать основную массу гостей —
    // а ради этого сравнения она и существует (docs/01, раздел 4.2).
    // Заодно у каждого чека гарантированно есть запись: transactionId не пуст,
    // счётчик визитов растёт ровно один раз, отмена чека возвращает и его.
    const earnOutcome = await (async () => {
      const result = await this.ledger.earn(
        {
          membershipId: preview.membershipId,
          amount: preview.pointsToEarn,
          basisAmount: preview.amountToPay,
          idempotencyKey: receiptKey(tenantId, 'earn', input.receiptId),
          // Операции чека связываются номером чека — так задано в docs/01,
          // раздел 4.4: refType принимает receipt | offer_grant | referral | promo.
          // Отдельная сущность «транзакция» не нужна: чек и есть транзакция,
          // а отмена находит обе строки по одному refId.
          refType,
          refId: input.receiptId,
          ...(input.saleKindId === undefined ? {} : { saleKindId: input.saleKindId }),
          ...origin,
        },
        scope,
      )
      replayed = replayed || result.replayed
      transactionId = transactionId ?? result.entry.id
      return result
    })()

    // Процент с покупки — пригласившим друга, до трёх кругов (docs/02, раздел 5.6.2).
    // От уплаченного деньгами, как и начисление самому гостю.
    if (!preview.teamTest) {
      await this.shares.give(tenantId, current, input.receiptId, preview.amountToPay, config)

      // Блогеру — с покупки гостя его источника; один чек — одно начисление,
      // продажа по промокоду из POSitive, если придёт, заменит (docs/02, раздел 3.11).
      await this.partners.fromCommit(tenantId, {
        membershipId: preview.membershipId,
        receiptId: input.receiptId,
        paidMoney: preview.amountToPay,
      })
    }

    await this.prisma.forTenant(tenantId, async (tx) => {
      await tx.transactionPreview.updateMany({
        where: { id: preview.id, tenantId, committedAt: null },
        // Номер чека — чтобы повтор проведения нашёл этот предрасчёт и досоздал промокоды.
        data: { committedAt: new Date(), committedReceiptId: input.receiptId },
      })
    })

    // Статус — после чека: следующий чек гость пробивает уже по новым ставкам.
    await this.rules.refreshTier(tenantId, preview.membershipId, config)
    // Друг купил впервые — у пригласившего стало на одну рекомендацию больше.
    if (!preview.teamTest) {
      await this.rules.refreshInviterTier(tenantId, current, config)
    }

    // Не общий `replayed`: списание могло пройти в прошлую попытку, а чек завершён только сейчас.
    if (!earnOutcome.replayed) {
      await spendPointsIntent(this.prisma, tenantId, current.guestId)
    }

    const grantsIssued = await this.issueCheckGrants(tenantId, preview, input.receiptId)

    if (transactionId === null) {
      // Недостижимо: запись начисления создаётся всегда, включая нулевую.
      // Ветка оставлена как страховка от будущего рефакторинга.
      throw new Error('Чек проведён без единой записи журнала — это ошибка логики')
    }

    // Начисление есть у каждого чека, поэтому итоговый баланс — его снимок,
    // а сумма начисления — ровно из предрасчёта, который и проводили.
    return {
      transactionId,
      redeemed,
      earned: preview.pointsToEarn,
      discount: discountOf(preview),
      welcomeBonus: welcomed === null ? 0 : config.welcomeBonus.amount,
      newBalance: await this.readBalance(tenantId, earnOutcome.entry.membershipId),
      replayed,
      grantsIssued,
    }
  }

  /**
   * Отмена проведённого чека. docs/02, раздел 3.5.
   *
   * `transactionId` — идентификатор ЛЮБОЙ записи чека (commit возвращает первую):
   * по нему находится номер чека, а по номеру — все его записи. Компенсируется
   * каждая, в порядке создания; списание и начисление отменяются парой.
   *
   * ОКНО И РОЛИ. Кассиру — 15 минут с момента операции, дальше только менеджер
   * или владелец, и только с комментарием. Комментарий менеджера обязателен
   * ВСЕГДА, не только после окна: его отмена не ограничена ничем, и без
   * объяснения неотличима от заметания следов.
   *
   * ПРОМОКОДЫ ЗА ЧЕК АННУЛИРУЮТСЯ ВМЕСТЕ С НИМ — невостребованные. Иначе «провести
   * и отменить» раздавало бы подарки без покупки.
   *
   * ЧЕГО ЗДЕСЬ НЕТ. Снятие награды сотруднику — механики ещё нет (Срез 5).
   * Комментарий уходит в лог с requestId;
   * постоянное хранилище — AuditLog — приедет со Срезом 5. Это учтённый долг,
   * а не забытая строчка.
   */
  async voidTransaction(
    transactionId: string,
    reason: ReversalReason,
    comment: string | undefined,
  ): Promise<PosVoidResult> {
    const { tenantId, role, actorId, requestId } = TenantContext.getOrThrow()

    const { anchor, entries } = await this.loadReceipt(tenantId, transactionId, 'Отменять')
    const legs = entries.filter((entry) =>
      (RECEIPT_LEG_TYPES as readonly string[]).includes(entry.type),
    )

    if (legs.length === 0) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Операция не найдена' },
      })
    }

    // ПОВТОР ОТМЕНЫ — ДО ПРОВЕРОК ПРАВ И ОКНА, по той же причине, что и в commit:
    // путь повтора не переспрашивает состояние, которое изменил первый вызов.
    // Кассир отменил чек на четырнадцатой минуте, связь оборвалась, планшет
    // повторил на шестнадцатой — и получал `VOID_WINDOW_EXPIRED` за работу,
    // которая уже сделана. Отмена целиком проведена, значит повтор обязан
    // вернуть её результат.
    const alreadyVoided = await this.findCompletedReversal(tenantId, transactionId, legs)

    if (alreadyVoided !== null) {
      // Первый вызов мог оборваться после компенсаций, но до промокодов и процентов.
      await this.voidCheckGrants(tenantId, anchor.refId)
      await this.grants.voidCrossGrants(
        tenantId,
        anchor.guestId,
        legs.map((leg) => leg.id),
      )
      await this.shares.takeBack(tenantId, anchor.membershipId, anchor.refId)
      await this.partners.refundFromCommit(tenantId, anchor.refId, Number.MAX_SAFE_INTEGER)
      await this.rules.takeBackFirstPurchaseGifts(
        tenantId,
        anchor.membershipId,
        await this.loadConfig(tenantId),
      )
      return alreadyVoided
    }

    const ageMs = Date.now() - (legs[0]?.createdAt.getTime() ?? 0)
    const isCashier = role === 'CASHIER'

    // Кассир отменяет только СВОЙ чек. Иначе пятнадцать минут окна — это
    // пятнадцать минут, за которые любой кассир смены снимает чужие чеки:
    // начисление уходит, а в журнале отмены стоит его имя, не того, кто
    // принимал гостя. Чужой чек — к менеджеру, с комментарием (docs/05, раздел 6.6).
    if (isCashier && legs.some((leg) => leg.actorId !== actorId)) {
      throw new ForbiddenException({
        error: {
          code: 'VOID_NOT_OWN_RECEIPT',
          message: 'Чек проводил другой сотрудник — отменить его может менеджер',
        },
      })
    }

    if (isCashier && ageMs > VOID_WINDOW_MINUTES * 60_000) {
      // 403, а не 404: операция своя и существует, не хватает именно прав.
      throw new ForbiddenException({
        error: {
          code: 'VOID_WINDOW_EXPIRED',
          message: 'Окно отмены кассира истекло — позовите менеджера',
        },
      })
    }

    if (!isCashier && (comment === undefined || comment.trim().length === 0)) {
      throw new BadRequestException({
        error: {
          code: 'COMMENT_REQUIRED',
          message: 'Отмена менеджером или владельцем — только с комментарием',
        },
      })
    }

    if (comment !== undefined) {
      // PII здесь нет: причина, номер чека и сквозной requestId.
      this.logger.log(
        `Отмена чека ${anchor.refId}: причина ${reason}, комментарий «${comment}», requestId ${requestId}`,
      )
    }

    const scope = { tenantId }
    const origin = cashOrigin(actorId)

    await this.voidCheckGrants(tenantId, anchor.refId)

    const reversals: Array<{ entryId: string; reversalId: string; amount: number }> = []
    let replayed = true

    for (const leg of legs) {
      try {
        const result = await this.ledger.reverse(
          {
            entryId: leg.id,
            // Ключ выводится из ключа исходной записи: повтор отмены того же
            // чека при любом числе ретраев попадает в те же ключи и получает
            // прежние компенсации, а не вторые.
            idempotencyKey: `pos:void:${leg.idempotencyKey}`,
            reason,
            ...(comment === undefined ? {} : { comment }),
            ...origin,
          },
          scope,
        )
        replayed = replayed && result.replayed
        reversals.push({
          entryId: leg.id,
          reversalId: result.entry.id,
          amount: result.entry.amount,
        })
      } catch (error) {
        if (!(error instanceof AlreadyReversedError)) {
          throw error
        }
        // Запись уже компенсирована другим путём (вручную из бэк-офиса).
        // Для кассы исход тот же — «чек отменён»: находим существующую
        // компенсацию и отвечаем как при повторе, а не пятисотим.
        const existing = await this.prisma.forTenant(tenantId, async (tx) =>
          tx.ledgerEntry.findFirst({ where: { tenantId, reversalOfId: leg.id } }),
        )
        if (existing === null) {
          throw error
        }
        reversals.push({ entryId: leg.id, reversalId: existing.id, amount: existing.amount })
      }
    }

    // Проценты пригласившим с этого чека — обратно: иначе «провести и отменить»
    // раздавало бы баллы друзьям без покупки.
    // Предложения соседних своих заведений — ПОСЛЕ компенсаций: их выдаёт фоновый разбор, и он
    // не выдаст по чеку, который уже отменён.
    await this.grants.voidCrossGrants(
      tenantId,
      anchor.guestId,
      legs.map((leg) => leg.id),
    )
    await this.shares.takeBack(tenantId, anchor.membershipId, anchor.refId)
    // И блогеру — начисление с этого чека, если оно пришло из кассы.
    await this.partners.refundFromCommit(tenantId, anchor.refId, Number.MAX_SAFE_INTEGER)

    // Подарки первой покупки — тоже, если это была единственная покупка гостя:
    // «провести и отменить» не должно дарить приветственные баллы и награду
    // пригласившему (docs/05, раздел 6.6). Следующая настоящая покупка выдаст их снова.
    await this.rules.takeBackFirstPurchaseGifts(
      tenantId,
      anchor.membershipId,
      await this.loadConfig(tenantId),
    )

    // Баланс читаем после всех компенсаций: порядок записей чека не обязан
    // совпадать с порядком компенсаций, «последняя строка цикла» — не истина.
    const balanceNow = await this.readBalance(tenantId, anchor.membershipId)

    return { transactionId, reversals, newBalance: balanceNow, replayed }
  }

  /**
   * Частичный возврат чека: доля баллов — назад гостю, доля начисленного — снять.
   *
   * Решение владельца 17.11.2026 на «что делать с баллами при частичном
   * возврате»: «Пересчитывать сами». До этого касса оставляла задачу человеку
   * («поправить баллы на ฿…») и начисленное не трогала вовсе.
   *
   * РАСЧЁТ. Вход — НАКОПЛЕННЫЕ по чеку суммы возврата (деньгами и баллами).
   *   • вернуть баллами — ровно `refundedPoints`, но не больше списанного чеком:
   *     сколько оплаты баллами отдали гостю, столько баллов и вернулось;
   *   • снять — начисление × refundedMoney / база начисления (деньги чека),
   *     к ближайшему, не больше начисленного. Начисляли с денег (5% с денежной
   *     части) — с возвращённых денег и снимаем.
   * В журнал пишется только разница с уже записанным: опоздавший из очереди
   * старый возврат ничего не делает, повтор — тоже.
   *
   * КЛЮЧ — от цели, а не от номера возврата: `…:p<всего вернуть>` и
   * `…:e<всего снять>`. Два одновременных досыла одного возврата (сразу и из
   * очереди) считают одну цель и упираются в один ключ — вторая строка не
   * появится. Номер возврата уходит в лог.
   *
   * ПРОЦЕНТ ПРИГЛАСИВШИМ — соразмерно возвращённым деньгам (решение владельца 22.12.2026,
   * `shares.refundPart`), как начисление самому гостю и награда блогеру.
   *
   * ЧТО НЕ ТРОГАЕМ: визит (часть чека оплачена), подарок за первую покупку и промокоды за чек —
   * это забирает только полная отмена. Без окна и без комментария: возврат приходит от сервера
   * кассы, где его уже провёл человек со своими правами.
   */
  async refundTransaction(transactionId: string, input: PosRefundInput): Promise<PosRefundResult> {
    const { tenantId, actorId, requestId } = TenantContext.getOrThrow()
    const { anchor, entries } = await this.loadReceipt(tenantId, transactionId, 'Возвращать')
    const receiptId = anchor.refId

    const earn = entries.find((entry) => entry.type === 'EARN')
    const redeem = entries.find((entry) => entry.type === 'REDEEM')
    const reversed = new Set(entries.map((entry) => entry.reversalOfId))

    if ((earn && reversed.has(earn.id)) || (redeem && reversed.has(redeem.id))) {
      // Чек уже отменён целиком: вернулось всё, долей больше нет.
      throw new ConflictException({
        error: { code: 'ALREADY_VOIDED', message: 'Чек уже отменён целиком' },
      })
    }

    // Доли — ADJUST по чеку: «+» вернули баллы, «−» сняли начисленное.
    const parts = entries.filter((entry) => entry.type === 'ADJUST' && !reversed.has(entry.id))
    const returnedBefore = parts.reduce((sum, e) => sum + Math.max(0, e.amount), 0)
    const takenBefore = parts.reduce((sum, e) => sum + Math.max(0, -e.amount), 0)

    const targetReturn = Math.min(-(redeem?.amount ?? 0), input.refundedPoints)
    const targetTake = partOfEarned(earn?.amount ?? 0, earn?.basisAmount ?? 0, input.refundedMoney)
    const toReturn = Math.max(0, targetReturn - returnedBefore)
    const toTake = Math.max(0, targetTake - takenBefore)
    // Ключ привязан к первой записи чека: номер чека длиной до 64 не влез бы в 128.
    const keyBase = `pos:${tenantId}:part:${(earn ?? redeem ?? anchor).id}`
    // Сначала вернуть, потом снять: так баланс реже проходит через минус.
    const steps = [
      { amount: toReturn, key: `${keyBase}:p${targetReturn}` },
      {
        amount: -toTake,
        key: `${keyBase}:e${targetTake}`,
        basisAmount: Math.min(input.refundedMoney, earn?.basisAmount ?? 0),
      },
    ].filter((step) => step.amount !== 0)

    let newBalance: number | null = null
    for (const step of steps) {
      const result = await this.ledger.refundReceiptPart(
        {
          membershipId: anchor.membershipId,
          amount: step.amount,
          idempotencyKey: step.key,
          refId: receiptId,
          refType: anchor.refType,
          ...(step.basisAmount === undefined ? {} : { basisAmount: step.basisAmount }),
          ...cashOrigin(actorId),
        },
        { tenantId },
      )
      newBalance = await this.readBalance(tenantId, result.entry.membershipId)
    }

    // Блогеру — соразмерно возвращённым деньгам (накопленно, как и здесь).
    await this.partners.refundFromCommit(tenantId, receiptId, input.refundedMoney)

    // Процент пригласившим — тоже соразмерно (решение владельца 22.12.2026): база процента — деньги
    // чека (`earn.basisAmount`), как и у начисления самому гостю. Нет начисления — нет и процентов.
    await this.shares.refundPart(
      tenantId,
      anchor.membershipId,
      receiptId,
      input.refundedMoney,
      earn?.basisAmount ?? 0,
    )

    if (steps.length > 0) {
      this.logger.log(
        `Частичный возврат ${input.refundId} по чеку ${receiptId}: вернуть ${toReturn}, снять ${toTake}, requestId ${requestId}`,
      )
    }

    return {
      transactionId,
      refundId: input.refundId,
      pointsReturned: toReturn,
      pointsTakenBack: toTake,
      totalReturned: Math.max(returnedBefore, targetReturn),
      totalTakenBack: Math.max(takenBefore, targetTake),
      // Записали — баланс в последней строке; повтор — читаем.
      newBalance: newBalance ?? (await this.readBalance(tenantId, anchor.membershipId)),
      replayed: steps.length === 0,
    }
  }

  /**
   * Чек по любой его записи: сама запись и все записи чека этого гостя.
   * `verb` — в текст отказа: «Отменять / Возвращать можно только…».
   * Одна транзакция `forTenant` вместо двух подряд.
   */
  private async loadReceipt(tenantId: string, transactionId: string, verb: string) {
    const found = await this.prisma.forTenant(tenantId, async (tx) => {
      const anchor = await tx.ledgerEntry.findFirst({ where: { id: transactionId, tenantId } })
      if (anchor === null || !isReceiptRef(anchor.refType) || anchor.refId === null) {
        return { anchor, entries: [] }
      }
      const entries = await tx.ledgerEntry.findMany({
        where: {
          tenantId,
          membershipId: anchor.membershipId,
          refType: anchor.refType,
          refId: anchor.refId,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      return { anchor, entries }
    })

    const { anchor, entries } = found
    if (anchor === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Операция не найдена' },
      })
    }
    const { refType, refId } = anchor
    if (!isReceiptRef(refType) || refId === null) {
      throw new BadRequestException({
        error: {
          code: 'NOT_A_RECEIPT',
          message: `${verb} можно только операции, проведённые чеком`,
        },
      })
    }
    if (!entries.some((entry) => entry.type === 'EARN' || entry.type === 'REDEEM')) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Операция не найдена' },
      })
    }
    return { anchor: { ...anchor, refId, refType }, entries }
  }

  /** Баланс участия сейчас — после записей, порядок которых не обязан совпадать с циклом. */
  private async readBalance(tenantId: string, membershipId: string): Promise<number> {
    // В сети — баланс сети гостя: его и видит кассир (core/points-network.ts).
    return this.prisma.forTenant(tenantId, async (tx) =>
      membershipPoints(tx, tenantId, membershipId),
    )
  }

  /**
   * Отмена, доведённая до конца: у каждой ноги чека уже есть своя компенсация.
   *
   * Частичной отмены здесь быть не должно — все ноги гасятся в одном проходе, —
   * но если первый вызов оборвался посередине, отмена не считается завершённой
   * и повтор идёт обычным путём, дописывая недостающие компенсации.
   */
  /**
   * Правила кассы этого заведения.
   *
   * Экран кассы обязан знать их до ввода: иначе поле номера чека подписано
   * «необязательно», кассир его пропускает, а сервер отвечает отказом —
   * при госте, который стоит у стойки.
   *
   * Наружу уходят ТОЛЬКО правила кассира. Ставки начисления, лестница статусов
   * и мотивация персонала остаются в бэк-офисе: касса ими не распоряжается,
   * а лишние поля в ответе — лишняя поверхность.
   */
  async config(): Promise<PosConfig> {
    const { tenantId } = TenantContext.getOrThrow()
    const { cashierRules } = await this.loadConfig(tenantId)

    // Справочник тегов едет на кассу только когда ими разрешено пользоваться:
    // иначе список тегов заведения читался бы кассиром без всякого повода.
    const tags =
      cashierRules.showGuestTags && cashierRules.allowTagging
        ? await this.prisma.forTenant(tenantId, async (tx) =>
            tx.tag.findMany({
              where: { tenantId },
              orderBy: { name: 'asc' },
              select: { id: true, name: true, color: true },
            }),
          )
        : []

    return {
      requireReceiptNumber: cashierRules.requireReceiptNumber,
      maxManualAmount: cashierRules.maxManualAmount,
      allowManualEntry: cashierRules.allowManualEntry,
      tags,
      // Что кассиру открыто на его экране — решает владелец в настройках.
      // Касса узнаёт это здесь, до того как нарисует вкладки: вкладка, ведущая
      // в отказ, хуже отсутствующей.
      showOwnHistory: cashierRules.showOwnHistory,
      showOwnStats: cashierRules.showOwnStats,
      allowInvite: cashierRules.allowInvite,
      posCounts: await this.prisma.forTenant(tenantId, async (tx) =>
        posCountsReceipts(tx, tenantId, cashierRules),
      ),
      visitsOnly: await this.prisma.forTenant(
        tenantId,
        async (tx) =>
          (await tx.visitCard.findUnique({ where: { tenantId }, select: { withPoints: true } }))
            ?.withPoints === false,
      ),
    }
  }

  /**
   * Что кассир может выбрать при проведении чека.
   *
   * ТОЛЬКО ВКЛЮЧЁННЫЕ. Выключенный вид остаётся в журнале ради истории, но
   * предлагать его к выбору значило бы, что выключатель работает только
   * в бэк-офисе, а на кассе — нет.
   *
   * Пустой список — норма, а не ошибка: справочник ведут не все заведения,
   * и до его появления не вёл никто. Касса в этом случае просто не показывает
   * выбор, а чек проводится как раньше.
   */
  async saleKinds(): Promise<SaleKind[]> {
    const { tenantId } = TenantContext.getOrThrow()

    const rows = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.saleKind.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, sortOrder: true, isActive: true },
      }),
    )

    return rows
  }

  /**
   * Погашение промокода на кассе. docs/02, раздел 3.4.
   *
   * ПОЧЕМУ ЗДЕСЬ ТОНКО, А ВСЯ РАБОТА В OfferGrantService. Железное правило 6
   * (CLAUDE.md) требует, чтобы партнёрские награды гасились через тот же
   * сервис, что и обычные промокоды, без «отдельных партнёрских кодов».
   * Значит этот метод — дверь снаружи, а не вторая реализация погашения:
   * атомарность, порядок проверок и коды ошибок живут в одном месте.
   *
   * КОДЫ ОШИБОК ДОХОДЯТ ДО КАССЫ КАК ЕСТЬ. Кассир должен понимать, что
   * сказать гостю: «код уже погашен», «срок истёк» и «не то время суток» —
   * три разных разговора. Это сознательно иначе, чем во входе в панель
   * платформы, где все причины отказа слиты в одну: там ответ читает тот,
   * кто подбирает, здесь — тот, кто обслуживает.
   */
  /**
   * Выдать награду из каталога за баллы. docs/02, раздел 3.8.
   *
   * ДОСТАТОЧНОСТЬ ПРОВЕРЯЕТ ЖУРНАЛ, А НЕ ЭТОТ КОД. Проверка «хватает ли»
   * снаружи транзакции обгоняется параллельным списанием на второй кассе;
   * `ledger.redeem` делает её внутри и отказывает честно.
   *
   * ПОВТОР БЕЗОПАСЕН: ключ идемпотентности строится из `redemptionId`, который
   * придумывает касса. Планшет, отправивший запрос дважды из-за сети, спишет
   * баллы один раз.
   */
  /**
   * Награды за баллы, которые кассир может выдать этому гостю. docs/02, раздел 3.8.
   *
   * Чужое участие — 404, как и несуществующее: по ответу не узнать, что гость
   * где-то есть. «Хватает» — по балансу сейчас; окончательно решает журнал при
   * выдаче, потому что вторая касса может успеть списать раньше.
   */
  async rewards(membershipId: string): Promise<PosRewards> {
    const { tenantId } = TenantContext.getOrThrow()

    return this.prisma.forTenant(tenantId, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: { id: membershipId, tenantId },
        select: { guestId: true, pointsBalance: true },
      })

      if (membership === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Участие не найдено' },
        })
      }

      const balance = await pointsOf(tx, membership.guestId, membership.pointsBalance)

      const items = await tx.catalogItem.findMany({
        where: { tenantId, isActive: true, pointsPrice: { not: null } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, pointsPrice: true, imageUrl: true },
      })

      return {
        balance,
        items: items.flatMap((item) =>
          item.pointsPrice === null
            ? []
            : [
                {
                  id: item.id,
                  name: item.name,
                  pointsPrice: item.pointsPrice,
                  imageUrl: item.imageUrl,
                  affordable: balance >= item.pointsPrice,
                },
              ],
        ),
      }
    })
  }

  async redeemReward(input: RedeemRewardInput): Promise<RedeemRewardResult> {
    const { tenantId } = TenantContext.getOrThrow()
    const actorId = await this.actorOf(tenantId, input.cashier)

    const item = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.catalogItem.findFirst({
        where: { id: input.itemId, tenantId, isActive: true },
        select: { name: true, pointsPrice: true },
      }),
    )

    if (item === null || item.pointsPrice === null) {
      // Снятая с витрины позиция и позиция без цены в баллах — для кассы одно
      // и то же: выдавать нечего.
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Такой награды нет на витрине' },
      })
    }

    try {
      const result = await this.ledger.redeem(
        {
          membershipId: input.membershipId,
          amount: item.pointsPrice,
          idempotencyKey: rewardKey(tenantId, input.redemptionId),
          refType: 'catalog_item',
          refId: input.itemId,
          ...cashOrigin(actorId),
        },
        { tenantId },
      )

      return {
        itemName: item.name,
        pointsSpent: item.pointsPrice,
        balanceAfter: await this.readBalance(tenantId, result.entry.membershipId),
      }
    } catch (error) {
      if (error instanceof InsufficientBalanceError) {
        throw new BadRequestException({
          error: { code: 'INSUFFICIENT_BALANCE', message: 'У гостя не хватает баллов' },
        })
      }

      throw error
    }
  }

  /**
   * Кто сделал запись: сотрудник из токена или кассир POSitive POS из тела.
   *
   * Сервер кассы (`POS_LINK`) входит без сотрудника, поэтому человека называет
   * тело — и лояльность заводит ему сотрудника без входа (`Staff.posStaffRef`).
   * Имя догоняет: кассира переименовали в кассе — отчёт покажет новое имя.
   *
   * От входа по PIN тело не слушаем: там человек уже в токене, а чужое имя в
   * теле начисляло бы доплату за гостя кому угодно.
   */
  private async actorOf(tenantId: string, cashier: PosCashier | undefined): Promise<string | null> {
    const { actorId, role } = TenantContext.getOrThrow()

    if (role !== 'POS_LINK' || cashier === undefined) {
      return actorId
    }

    const where = { tenantId_posStaffRef: { tenantId, posStaffRef: cashier.ref } }
    const upsert = () =>
      this.prisma.forTenant(tenantId, async (tx) =>
        tx.staff.upsert({
          where,
          create: {
            tenantId,
            role: 'CASHIER',
            displayName: cashier.name,
            posStaffRef: cashier.ref,
          },
          update: { displayName: cashier.name },
          select: { id: true },
        }),
      )

    try {
      return (await upsert()).id
    } catch (error) {
      // Два первых чека одного кассира разом: второй упирается в уникальность —
      // строка уже есть, повтор её обновит.
      if (isUniqueViolation(error)) {
        return (await upsert()).id
      }

      throw error
    }
  }

  /**
   * Витрина наград без гостя — бэк-офису кассы связать награду с блюдом. `all` — и позиции без
   * цены в баллах: их дарят спецпредложением. Прежняя касса ждёт только награды за баллы.
   */
  async catalog(all = false): Promise<PosCatalog> {
    const { tenantId } = TenantContext.getOrThrow()

    const items = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.catalogItem.findMany({
        where: { tenantId, isActive: true, ...(all ? {} : { pointsPrice: { not: null } }) },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, pointsPrice: true, imageUrl: true },
      }),
    )

    return { items }
  }

  /**
   * Отменить выдачу награды: баллы назад гостю.
   *
   * Касса зовёт, когда чек с подарком не записался или его вернули целиком.
   * Ключ компенсации выводится из ключа выдачи — повтор попадает в него же.
   * Выдачи не было — `found: false`: касса могла не дождаться ответа на запрос,
   * который до нас так и не дошёл, и отменять тогда нечего.
   */
  async voidReward(redemptionId: string): Promise<RedeemRewardVoidResult> {
    const { tenantId, actorId } = TenantContext.getOrThrow()
    const key = rewardKey(tenantId, redemptionId)

    const entry = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findFirst({
        where: { tenantId, idempotencyKey: key },
        select: { id: true, membershipId: true },
      }),
    )

    if (entry === null) {
      return { found: false, pointsReturned: 0, balanceAfter: null, replayed: false }
    }

    let replayed: boolean
    let amount: number

    try {
      const result = await this.ledger.reverse(
        {
          entryId: entry.id,
          idempotencyKey: `pos:void:${key}`,
          reason: 'RECEIPT_VOIDED',
          ...cashOrigin(actorId),
        },
        { tenantId },
      )
      replayed = result.replayed
      amount = result.entry.amount
    } catch (error) {
      if (!(error instanceof AlreadyReversedError)) {
        throw error
      }

      // Компенсировали другим путём (из бэк-офиса) — для кассы исход тот же.
      const existing = await this.prisma.forTenant(tenantId, async (tx) =>
        tx.ledgerEntry.findFirst({
          where: { tenantId, reversalOfId: entry.id },
          select: { amount: true },
        }),
      )
      if (existing === null) {
        throw error
      }
      replayed = true
      amount = existing.amount
    }

    return {
      found: true,
      pointsReturned: Math.abs(amount),
      balanceAfter: await this.readBalance(tenantId, entry.membershipId),
      replayed,
    }
  }

  async redeemGrant(input: {
    code: string
    receiptId?: string | undefined
    benefit?: number | undefined
    paidTotal?: number | undefined
  }): Promise<RedeemGrantResult> {
    const { tenantId, actorId } = TenantContext.getOrThrow()
    const now = new Date()

    let grant
    try {
      grant = await this.grants.redeem({
        code: input.code,
        tenantId,
        redeemedBy: actorId,
        receiptId: input.receiptId ?? null,
        benefit: input.benefit ?? null,
        paidTotal: input.paidTotal ?? null,
        now,
      })
    } catch (error) {
      if (!(error instanceof GrantRedeemError)) {
        throw error
      }

      throw new BadRequestException({ error: { code: error.code, message: error.message } })
    }

    // Название читаем ОТДЕЛЬНЫМ запросом, а не внутри погашения: погашение
    // обязано быть коротким и атомарным, а название — украшение ответа.
    // Его отсутствие не повод откатывать уже погашенный код.
    const offer = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.offer.findFirst({ where: { id: grant.offerId, tenantId }, select: { i18n: true } }),
    )

    return {
      grantId: grant.id,
      code: grant.code,
      offerId: grant.offerId,
      title: offer === null ? null : offerTitle(offer.i18n, 'ru'),
      redeemedAt: now.toISOString(),
      replayed: grant.replayed,
    }
  }

  private async findCompletedReversal(
    tenantId: string,
    transactionId: string,
    legs: readonly { id: string; membershipId: string }[],
  ): Promise<PosVoidResult | null> {
    const reversalEntries = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({
        where: { tenantId, reversalOfId: { in: legs.map((leg) => leg.id) } },
        select: { id: true, amount: true, reversalOfId: true },
      }),
    )

    const first = legs[0]

    // Пустой список сюда не приходит — выше он уже отсеян, — но проверяем
    // явно: `undefined` в `where` у Prisma значит «фильтр не применять», и
    // поиск участия ниже вернул бы ПРОИЗВОЛЬНОЕ участие заведения вместе
    // с чужим балансом. Ошибка молчаливая, поэтому дверь закрыта заранее.
    if (first === undefined || reversalEntries.length < legs.length) {
      return null
    }

    const byLeg = new Map(reversalEntries.map((entry) => [entry.reversalOfId, entry]))
    const reversals: Array<{ entryId: string; reversalId: string; amount: number }> = []

    for (const leg of legs) {
      const reversal = byLeg.get(leg.id)

      if (reversal === undefined) {
        return null
      }

      reversals.push({ entryId: leg.id, reversalId: reversal.id, amount: reversal.amount })
    }

    const balanceNow = await this.readBalance(tenantId, first.membershipId)

    // `transactionId` отдаём тот же, что пришёл в запросе, — ровно как на
    // прямом пути: касса повторяет свой запрос и должна узнать свой ответ.
    return { transactionId, reversals, newBalance: balanceNow, replayed: true }
  }

  /**
   * Ищет уже проведённый чек и восстанавливает ответ, отданный в первый раз.
   *
   * Источник истины — сам журнал, а не предрасчёт: повтор может приехать
   * с другим `previewId` (касса пересчитала и отправила заново), и тогда суммы
   * из свежего предрасчёта разошлись бы с тем, что реально записано.
   *
   * Отмены (`REVERSAL`) намеренно не учитываются: у них тот же `refId`, но
   * отменённый чек — это по-прежнему проведённый чек, и повтор его проведения
   * обязан вернуть тот самый первый ответ. Отмена — отдельная операция со
   * своим ответом.
   */
  /**
   * Вид продажи обязан принадлежать этому заведению и быть включённым.
   *
   * ПРОВЕРКА НУЖНА ИМЕННО ЗДЕСЬ, А НЕ В БАЗЕ. Внешний ключ есть, но он
   * проверяет только существование строки — и делает это в обход политик RLS,
   * потому что проверка ссылочной целостности идёт от имени системы. То есть
   * кассир, подставивший в запрос идентификатор ЧУЖОГО вида продажи, получил бы
   * успешную запись: журнал заведения ссылался бы на справочник соседа.
   *
   * Выключенный вид отвергается по другой причине: заведение выключило его,
   * чтобы им перестали пользоваться. Разрешать выбирать его через API значило
   * бы, что выключатель работает только в интерфейсе.
   */
  private async assertSaleKindBelongsHere(
    tenantId: string,
    saleKindId: string | undefined,
  ): Promise<void> {
    if (saleKindId === undefined) {
      return
    }

    const kind = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.saleKind.findFirst({
        where: { id: saleKindId, tenantId, isActive: true },
        select: { id: true },
      }),
    )

    if (kind === null) {
      throw new BadRequestException({
        error: {
          code: 'SALE_KIND_NOT_FOUND',
          message: 'Вид продажи не найден или выключен',
        },
      })
    }
  }

  private async findCommittedReceipt(
    tenantId: string,
    receiptId: string,
  ): Promise<CommitResult | null> {
    const entries = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.ledgerEntry.findMany({
        where: {
          tenantId,
          refType: { in: [...RECEIPT_REF_TYPES] },
          refId: receiptId,
          type: { in: ['EARN', 'REDEEM'] },
        },
        select: {
          id: true,
          type: true,
          refType: true,
          amount: true,
          balanceAfter: true,
          basisAmount: true,
          membershipId: true,
        },
      }),
    )

    const earn = entries.find((entry) => entry.type === 'EARN')

    if (earn === undefined) {
      // Записей нет вовсе — чек новый. Либо есть списание без начисления:
      // первый вызов оборвался между двумя ногами чека. Второе — не повтор
      // завершённого чека, а недоведённый чек, и отдавать по нему готовый
      // ответ нельзя: начисление так и осталось бы ненаписанным. Пропускаем
      // на обычный путь — он допишет начисление, а списание там повторно
      // не создастся, ключ идемпотентности у него тот же.
      return null
    }

    const redeem = entries.find((entry) => entry.type === 'REDEEM')

    // Промокоды за чек: повтор возвращает выданные и досоздаёт недовыданные —
    // первый вызов мог оборваться между начислением и выдачей.
    const committed = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.transactionPreview.findFirst({
        where: { tenantId, committedReceiptId: receiptId },
        orderBy: [{ committedAt: 'desc' }, { id: 'asc' }],
        select: { guestId: true, offers: true, amount: true, redeem: true, amountToPay: true },
      }),
    )
    const grantsIssued =
      committed === null ? [] : await this.issueCheckGrants(tenantId, committed, receiptId)

    // Проценты пригласившим — тем же ключом: первый вызов мог оборваться после
    // начисления, но до них. Уже выданные повтор не задвоит.
    if (earn.refType === 'receipt') {
      await this.giveSharesAgain(tenantId, earn.membershipId, receiptId, earn.basisAmount ?? 0)
    }

    return {
      // Тот же порядок, что и на прямом пути: идентификатором операции служит
      // первая созданная строка — списание, если оно было, иначе начисление.
      transactionId: redeem?.id ?? earn.id,
      // В журнале списание хранится со знаком минус, наружу отдаётся модуль.
      redeemed: redeem === undefined ? 0 : Math.abs(redeem.amount),
      earned: earn.amount,
      discount: committed === null ? 0 : discountOf(committed),
      welcomeBonus: await this.welcomeOfReceipt(tenantId, earn.membershipId, earn.id),
      newBalance: await this.readBalance(tenantId, earn.membershipId),
      replayed: true,
      grantsIssued,
    }
  }

  /**
   * Промокоды за чек — по акциям, применённым в предрасчёте. docs/03, раздел 4:
   * «генерируется по факту оплаты, не заранее».
   *
   * КЛЮЧ — ЗАВЕДЕНИЕ, ЧЕК И АКЦИЯ. Повтор проведения возвращает те же коды
   * и досоздаёт недовыданные: касса, потерявшая связь посреди выдачи, повторит
   * чек, и гость получит ровно один код за акцию.
   *
   * ЛИМИТЫ ПРОВЕРЯЮТСЯ ЕЩЁ РАЗ. Между предрасчётом и оплатой последний промокод
   * мог уйти другому гостю, а владелец — поставить акцию на паузу. Предрасчёт
   * обещал, проведение сверяет: не хватило — кода нет, и кассир видит это
   * на экране результата, а не гость в пустом кошельке.
   */
  private async issueCheckGrants(
    tenantId: string,
    preview: { guestId: string; offers: Prisma.JsonValue },
    receiptId: string,
  ): Promise<IssuedGrant[]> {
    const stored = StoredOffers.safeParse(preview.offers)

    if (!stored.success) {
      // Снимок пишет только предрасчёт этого же сервиса: не разобрался — значит
      // поломка кода, и молчать о ней нельзя. Баллы при этом уже начислены.
      this.logger.error(`Акции предрасчёта не разбираются: промокоды за чек ${receiptId} не выданы`)
      return []
    }

    const issued: IssuedGrant[] = []

    for (const offer of stored.data) {
      if (offer.grantValidityDays === null) {
        continue
      }

      const key = `${grantKeyPrefix(tenantId, receiptId)}${offer.offerId}`
      const grant =
        (await this.grants.findByIdempotencyKey(tenantId, key)) ??
        (await this.issueWithinLimits(
          tenantId,
          preview.guestId,
          offer.offerId,
          offer.grantValidityDays,
          key,
        ))

      if (grant !== null) {
        issued.push({
          grantId: grant.id,
          offerId: grant.offerId,
          title: offer.title,
          codeTail: grant.code.slice(-4),
          expiresAt: grant.expiresAt.toISOString(),
        })
      }
    }

    return issued
  }

  private async issueWithinLimits(
    tenantId: string,
    guestId: string,
    offerId: string,
    validityDays: number,
    key: string,
  ): Promise<GrantView | null> {
    const offer = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.offer.findFirst({
        where: { id: offerId, tenantId },
        select: {
          status: true,
          limits: true,
          reward: true,
          tenant: { select: { timezone: true } },
        },
      }),
    )

    if (offer === null || offer.status !== 'LIVE') {
      return null
    }

    const now = new Date()
    const reward = specialOf(offer.reward)
    const common = { offerId, guestId, tenantId, idempotencyKey: key, now }

    try {
      return reward === null
        ? await this.grants.issue({ ...common, validityDays, limits: issueLimits(offer.limits) })
        : await this.grants.issueSpecial({
            ...common,
            reward,
            limits: offer.limits,
            timezone: offer.tenant.timezone,
          })
    } catch (error) {
      // Последний код ушёл соседней кассе между предрасчётом и оплатой.
      if (error instanceof OfferSoldOutError) {
        return null
      }

      throw error
    }
  }

  /**
   * Аннулировать невостребованные промокоды за чек. Погашенные остаются
   * погашенными: подарок уже отдан, и забрать его может разговор, а не кнопка.
   */
  private async voidCheckGrants(tenantId: string, receiptId: string | null): Promise<void> {
    if (receiptId === null) {
      return
    }

    await this.prisma.forTenant(tenantId, async (tx) =>
      tx.offerGrant.updateMany({
        where: {
          tenantId,
          state: 'ISSUED',
          nonce: { startsWith: grantKeyPrefix(tenantId, receiptId) },
        },
        data: { state: 'VOID' },
      }),
    )
  }

  /**
   * Приветственные баллы, пришедшие с проведённым чеком, — для повтора проведения.
   *
   * Подарок за первую покупку выдаётся ровно на первом чеке участия, поэтому он
   * «принадлежит» этому чеку, если раньше чеков не было. Иначе повтор вернул бы
   * ноль, и экран успеха снова умолчал бы о подарке.
   */
  private async welcomeOfReceipt(
    tenantId: string,
    membershipId: string,
    earnId: string,
  ): Promise<number> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const [{ active: welcome }, earn] = await Promise.all([
        readGiftAttempts(tx, tenantId, welcomeKey(membershipId)),
        tx.ledgerEntry.findFirst({
          where: { id: earnId, tenantId },
          select: { createdAt: true },
        }),
      ])

      if (welcome === null || earn === null) {
        return 0
      }

      const earlier = await tx.ledgerEntry.count({
        where: {
          tenantId,
          membershipId,
          type: 'EARN',
          refType: { in: [...RECEIPT_REF_TYPES] },
          createdAt: { lt: earn.createdAt },
        },
      })

      return earlier === 0 ? welcome.amount : 0
    })
  }

  /** Повтор проведения: досоздать проценты пригласившим, если первый вызов не успел. */
  private async giveSharesAgain(
    tenantId: string,
    membershipId: string,
    receiptId: string,
    basisAmount: number,
  ): Promise<void> {
    // Блогеру — тоже: первый вызов мог оборваться до его начисления.
    await this.partners.fromCommit(tenantId, { membershipId, receiptId, paidMoney: basisAmount })

    const buyer = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.membership.findFirst({
        where: { id: membershipId, tenantId },
        select: { id: true, referredById: true, isControlGroup: true },
      }),
    )

    if (buyer === null || buyer.referredById === null) {
      return
    }

    await this.shares.give(tenantId, buyer, receiptId, basisAmount, await this.loadConfig(tenantId))
  }

  private async loadConfig(tenantId: string): Promise<ReturnType<typeof parseProgramConfig>> {
    const tenant = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.tenant.findFirst({ where: { id: tenantId }, select: { settings: true } }),
    )

    if (tenant === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Заведение не найдено' },
      })
    }

    try {
      return parseProgramConfig(tenant.settings)
    } catch (error) {
      // Настройки заведения не разбираются схемой. Это не вина кассира и не
      // ошибка запроса: в базе лежит конфигурация, которую приложение прочитать
      // не может. Без этой ветки ZodError уходил в обработчик Nest по умолчанию
      // и превращался в «Internal server error» без кода и без подробностей —
      // касса вставала, а причина была видна только в логе сервера.
      //
      // Подробности пишем в лог (там их прочитает поддержка), наружу отдаём код,
      // по которому видно, куда идти чинить. Сами настройки в ответ не кладём:
      // это конфигурация заведения, а отвечаем мы устройству кассы.
      this.logger.error(
        `Настройки заведения ${tenantId} не проходят проверку контракта`,
        error instanceof Error ? error.stack : String(error),
      )

      throw new InternalServerErrorException({
        error: {
          code: 'TENANT_MISCONFIGURED',
          message: 'Настройки программы лояльности заведения повреждены. Обратитесь в поддержку.',
        },
      })
    }
  }
}
