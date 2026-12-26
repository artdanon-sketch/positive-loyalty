import { randomUUID } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import {
  OfferLimits,
  OfferReward,
  specialOpen,
  specialPeriod,
  specialReward,
} from '@positive/contracts'
import type { SpecialReward } from '@positive/contracts'

import type { Prisma } from '../generated/prisma/client'
import { partnerGrantKey } from './partner-grant-key'
import { PrismaService } from './prisma.service'
import { isUniqueViolation, randomCode } from './random-code'

/**
 * Выдача и погашение промокодов — единственная точка обеих операций.
 *
 * ─── ПОЧЕМУ ЭТОТ СЕРВИС ВАЖЕН ДАЛЬШЕ, ЧЕМ КАЖЕТСЯ ───────────────────────────
 *
 * Железное правило 6 (CLAUDE.md) называет его поимённо: партнёрства между
 * заведениями обязаны выдавать и гасить награды ЧЕРЕЗ НЕГО, а не заводить
 * «партнёрские коды» рядом. Значит всё, что здесь заложено — проверки,
 * атомарность, коды ошибок, — достанется и партнёрствам даром, а всякая
 * дыра здесь достанется им точно так же.
 *
 * ─── АТОМАРНОСТЬ ПОГАШЕНИЯ — ГЛАВНОЕ В ЭТОМ ФАЙЛЕ ───────────────────────────
 *
 * docs/02, раздел 3.4 предписывает буквально: `UPDATE ... WHERE id = … AND
 * state = 'ISSUED'` с проверкой, что изменилась ровно одна строка. Соблазн
 * написать «прочитали, проверили, обновили» здесь смертелен: два кассира,
 * одновременно пробившие один код, оба прочитают ISSUED, оба решат, что можно,
 * и заведение отдаст товар дважды.
 *
 * Условие в самом UPDATE снимает вопрос без транзакций и блокировок: второй
 * запрос изменит ноль строк и получит отказ.
 *
 * ─── ПОРЯДОК ПРОВЕРОК ЗАДАН ТЗ, А НЕ УДОБСТВОМ ──────────────────────────────
 *
 * docs/02, раздел 3.4: код существует → не использован → не истёк → тенант
 * совпадает → окно по времени суток. Первая непройденная возвращает СВОЙ код
 * ошибки. Здесь это не утечка: кассир должен понимать, что сказать гостю,
 * а гость и так держит этот код в руках.
 *
 * Это сознательно иначе, чем во входе админа платформы, где все причины
 * отказа слиты в одну: там ответ читает тот, кто подбирает, здесь — тот,
 * кто обслуживает.
 */

/**
 * Тираж исчерпан: по шаблону выдано столько, сколько разрешил владелец.
 * Повтор того же ключа сюда не попадает — он получает свой первый код.
 */
export class OfferSoldOutError extends Error {
  readonly code = 'OFFER_SOLD_OUT'

  constructor(readonly offerId: string) {
    super(`Тираж акции ${offerId} исчерпан`)
    this.name = 'OfferSoldOutError'
  }
}

/**
 * Свой код промокода уже занят в этом заведении другим промокодом.
 *
 * Бывает только у кодов, пришедших снаружи (`IssueGrantInput.code`): платформа
 * свои коды генерирует, и коллизия там — загадка, а не отказ.
 */
export class GrantCodeTakenError extends Error {
  readonly code = 'CODE_TAKEN'

  constructor(readonly grantCode: string) {
    super(`Код ${grantCode} уже выдан в этом заведении`)
    this.name = 'GrantCodeTakenError'
  }
}

/** Отказ в погашении. Код машиночитаемый — по нему касса рисует подсказку. */
export class GrantRedeemError extends Error {
  constructor(
    readonly code:
      | 'GRANT_NOT_FOUND'
      | 'GRANT_ALREADY_USED'
      | 'GRANT_EXPIRED'
      | 'GRANT_WRONG_TENANT'
      | 'GRANT_OUT_OF_WINDOW'
      | 'GRANT_NOT_STARTED'
      | 'GRANT_WITH_POINTS',
    message: string,
  ) {
    super(message)
    this.name = 'GrantRedeemError'
  }
}

export interface IssueGrantInput {
  readonly offerId: string
  readonly guestId: string
  readonly tenantId: string
  /** Сколько дней живёт код. Партнёрства передают своё значение из Term. */
  readonly validityDays: number
  /**
   * Точный срок вместо `validityDays`. Промокод POSitive живёт «до 31.12», а не
   * «N дней от выдачи» — пересчёт в дни сдвигал бы конец на час выдачи.
   */
  readonly expiresAt?: Date
  /**
   * Свой код вместо сгенерированного. Только для кодов, которые гостю уже
   * прислали словами (промокод POSitive): кошелёк обязан показать тот же текст.
   * Занят в заведении другим промокодом — `GrantCodeTakenError`.
   */
  readonly code?: string
  /**
   * Ключ идемпотентности. Повтор с тем же ключом вернёт ПЕРВЫЙ промокод,
   * а не выдаст второй.
   *
   * Нужен партнёрствам: событие кассы может прийти дважды — при повторной
   * доставке, при перезапуске обработчика, при ретрае. Гость не должен
   * получить два подарка за одну покупку, а заведение-донор — платить дважды.
   *
   * Ложится в колонку nonce, у которой уже есть UNIQUE. Гарантию даёт база,
   * а не проверка в коде: два одновременных события прошли бы проверку оба.
   */
  readonly idempotencyKey?: string
  readonly now: Date
  /**
   * Тираж: сколько всего кодов может быть выдано по этой акции. Проверяется
   * в той же транзакции, что и выдача, под блокировкой строки акции — иначе
   * два последних нажатия в момент запуска промо выдали бы сто первый код.
   * Нет — без ограничения (проверку делает вызывающий, как касса).
   */
  readonly totalQty?: number | null
  /**
   * Лимиты акции за чек — под той же блокировкой, что и `totalQty`. Коды, погашенные отменой
   * чека, не считаются: гость, чей чек отменили по ошибке, иначе не получил бы предложения
   * за настоящий.
   */
  readonly limits?: { readonly total: number | null; readonly perGuest: number | null }
  /** С какого момента код действует. Нет — с выдачи. */
  readonly startsAt?: Date
  /** Что написать гостю о коде — одной транзакцией с самим кодом. */
  readonly notices?: ReadonlyArray<{ readonly kind: OfferNoticeKind; readonly at: Date }>
  /** Личное сообщение «вам подарок» — тоже одной транзакцией. docs/02, раздел 5.6.15. */
  readonly tellGuest?: boolean
  /** Проверка в той же транзакции, до выдачи и на повторе тоже. Бросила — кода не было. */
  readonly before?: (tx: Prisma.TransactionClient) => Promise<void>
}

export type OfferNoticeKind = 'ISSUED' | 'REMINDER'

export interface RedeemGrantInput {
  readonly code: string
  readonly tenantId: string
  /** Кто гасит: сотрудник на кассе. Попадает в grant.redeemedBy. */
  readonly redeemedBy?: string | null
  /**
   * Чек, в котором гасят. КЛЮЧ ИДЕМПОТЕНТНОСТИ, а не украшение.
   *
   * Повтор с тем же номером возвращает первый ответ вместо отказа
   * «код уже погашен». Без него касса, потерявшая связь после успешного
   * погашения, при повторе решила бы, что операция не прошла, — и подарок
   * гостю не отдала бы, хотя код в базе уже сгорел.
   *
   * Не передан — повтор идемпотентным не будет: сопоставить его не с чем.
   */
  readonly receiptId?: string | null
  /** Сколько отдали и сколько гость заплатил — для отчёта владельцу. */
  readonly benefit?: number | null
  readonly paidTotal?: number | null
  readonly now: Date
}

export interface GrantView {
  readonly id: string
  readonly code: string
  readonly offerId: string
  readonly guestId: string
  readonly expiresAt: Date
  /**
   * Промокод не выдан заново, а возвращён по ключу идемпотентности.
   *
   * Вызывающему это важно: партнёрства не должны поднимать счётчик выдач
   * на повторе, иначе лимит «всего 200» исчерпается доставками событий,
   * а не гостями.
   */
  readonly replayed: boolean
}

/**
 * Двенадцать знаков вместо требуемых ТЗ восьми.
 *
 * docs/01 раздел 4.5 задаёт минимум восемь. На нашем алфавите из 31 символа
 * восемь знаков — это около 10^12 вариантов: для кода, который живёт неделю
 * и не имеет счётчика попыток на стороне кассы, маловато. Двенадцать дают
 * 10^18 и ничего не стоят: их всё равно не набирают руками, а сканируют.
 */
const CODE_LENGTH = 12

@Injectable()
export class OfferGrantService {
  private readonly logger = new Logger(OfferGrantService.name)

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Выдать гостю промокод по акции.
   *
   * Тенант передаётся отдельным полем и сверяется с акцией: выдать промокод
   * чужой акции нельзя даже случайной опечаткой в offerId.
   */
  async issue(input: IssueGrantInput): Promise<GrantView> {
    return this.prisma.forTenant(input.tenantId, async (tx) => {
      await input.before?.(tx)

      const offer = await tx.offer.findFirst({
        where: { id: input.offerId, tenantId: input.tenantId },
        select: { id: true },
      })

      if (offer === null) {
        // Политика RLS и так не отдала бы чужую акцию, но явная проверка
        // превращает «пусто» в понятную ошибку вместо загадочного отказа.
        throw new Error(`Акция ${input.offerId} не найдена в этом заведении`)
      }

      const expiresAt =
        input.expiresAt ?? new Date(input.now.getTime() + input.validityDays * 24 * 60 * 60 * 1000)

      const nonce = input.idempotencyKey ?? randomUUID()

      const totalQty = input.totalQty ?? null
      const limits = input.limits ?? { total: null, perGuest: null }

      if (totalQty !== null || limits.total !== null || limits.perGuest !== null) {
        // Повтор того же гостя — его первый код, даже когда тираж уже разошёлся:
        // «закончились» в ответ на второе нажатие по своему подарку было бы враньём.
        const replay = await tx.offerGrant.findUnique({
          where: { nonce },
          select: { id: true, code: true, offerId: true, guestId: true, expiresAt: true },
        })

        if (replay !== null) {
          return { ...replay, replayed: true }
        }

        // Очередь за последними кодами — на строке акции: вторая транзакция ждёт
        // первую и считает уже с её кодом (READ COMMITTED видит закоммиченное).
        await tx.$queryRaw`SELECT 1 FROM "Offer" WHERE "id" = ${input.offerId} AND "tenantId" = ${input.tenantId} FOR UPDATE`

        const { offerId, guestId } = input
        const live = { offerId, state: { not: 'VOID' } } as const

        if (
          (totalQty !== null && (await tx.offerGrant.count({ where: { offerId } })) >= totalQty) ||
          (limits.total !== null && (await tx.offerGrant.count({ where: live })) >= limits.total) ||
          (limits.perGuest !== null &&
            (await tx.offerGrant.count({ where: { ...live, guestId } })) >= limits.perGuest)
        ) {
          throw new OfferSoldOutError(offerId)
        }
      }

      // Точка отката вокруг вставки. Упёршись в UNIQUE, Postgres помечает
      // сломанной ВСЮ транзакцию, и поиск первого промокода ниже падал бы
      // с 25P02 «current transaction is aborted»: повтор отвечал 500 вместо
      // первого кода. Проверка «уже выдано?» у вызывающих спасала только от
      // последовательного повтора, не от гонки, а промо и день рождения
      // её не делают вовсе. Откат к точке чинит транзакцию и сохраняет
      // set_config контура — он выставлен до точки.
      await tx.$executeRaw`SAVEPOINT offer_grant_issue`

      try {
        const created = await tx.offerGrant.create({
          data: {
            offerId: input.offerId,
            tenantId: input.tenantId,
            guestId: input.guestId,
            code: input.code ?? randomCode(CODE_LENGTH),
            nonce,
            issuedAt: input.now,
            startsAt: input.startsAt ?? null,
            expiresAt,
          },
          select: { id: true, code: true, offerId: true, guestId: true, expiresAt: true },
        })

        if (input.notices !== undefined && input.notices.length > 0) {
          await tx.offerGrantNotice.createMany({
            data: input.notices.map((notice) => ({
              tenantId: input.tenantId,
              guestId: input.guestId,
              grantId: created.id,
              kind: notice.kind,
              nextAt: notice.at,
            })),
          })
        }

        if (input.tellGuest === true) {
          await tx.guestPointsNotice.createMany({
            data: [
              {
                tenantId: input.tenantId,
                guestId: input.guestId,
                grantId: created.id,
                nextAt: input.now,
              },
            ],
          })
        }

        await tx.$executeRaw`RELEASE SAVEPOINT offer_grant_issue`

        return { ...created, replayed: false }
      } catch (error) {
        // Повтор по ключу — не ошибка, а норма: событие пришло дважды.
        // Возвращаем ПЕРВЫЙ промокод, как это делает журнал баллов с
        // idempotencyKey (docs/02, раздел 0).
        if (!isUniqueViolation(error)) {
          throw error
        }

        if (input.idempotencyKey === undefined) {
          if (input.code !== undefined) {
            throw new GrantCodeTakenError(input.code)
          }

          throw error
        }

        await tx.$executeRaw`ROLLBACK TO SAVEPOINT offer_grant_issue`

        const existing = await tx.offerGrant.findUnique({
          where: { nonce },
          select: { id: true, code: true, offerId: true, guestId: true, expiresAt: true },
        })

        if (existing === null) {
          // Свой код занят другим промокодом заведения — ответ вызывающему.
          if (input.code !== undefined) {
            throw new GrantCodeTakenError(input.code)
          }

          // Нарушен другой UNIQUE — например, код случайно совпал.
          // Проглотить это значило бы выдать вместо промокода загадку.
          throw error
        }

        this.logger.debug(`Повтор выдачи по ключу: возвращён промокод ${existing.id}`)
        return { ...existing, replayed: true }
      }
    })
  }

  /**
   * Выдать спецпредложение: срок — днями заведения, которое даёт скидку, лимиты — под замком,
   * сообщения гостю — вместе с кодом. Одна выдача для кассы («там же, где купил») и для
   * условия между заведениями.
   */
  async issueSpecial(input: {
    readonly offerId: string
    readonly guestId: string
    readonly tenantId: string
    readonly reward: SpecialReward
    readonly limits: unknown
    readonly timezone: string
    readonly idempotencyKey: string
    readonly now: Date
  }): Promise<GrantView> {
    const { reward, now } = input
    const period = specialPeriod(reward, now, input.timezone)

    return this.issue({
      offerId: input.offerId,
      guestId: input.guestId,
      tenantId: input.tenantId,
      validityDays: reward.validityDays,
      idempotencyKey: input.idempotencyKey,
      now,
      limits: issueLimits(input.limits),
      startsAt: period.startsAt,
      expiresAt: period.expiresAt,
      notices: [
        { kind: 'ISSUED', at: now },
        ...(reward.message?.reminder === true && period.remindAt !== null
          ? [{ kind: 'REMINDER' as const, at: period.remindAt }]
          : []),
      ],
    })
  }

  /**
   * Чек отменили — неиспользованные предложения соседних заведений, выданные за него, гаснут.
   * Ключ кода выводится из условия, гостя и записи журнала: по ним и находим.
   */
  async voidCrossGrants(
    tenantId: string,
    guestId: string,
    entryIds: readonly string[],
  ): Promise<void> {
    const terms = await this.prisma.forTenant(tenantId, (tx) =>
      tx.partnershipTerm.findMany({
        where: { triggerTenantId: tenantId, offerId: { not: null } },
        select: { id: true, rewardTenantId: true },
      }),
    )

    for (const term of terms) {
      await this.prisma.forTenant(term.rewardTenantId, (tx) =>
        tx.offerGrant.updateMany({
          where: {
            tenantId: term.rewardTenantId,
            state: 'ISSUED',
            nonce: { in: entryIds.map((id) => partnerGrantKey(term.id, guestId, id)) },
          },
          data: { state: 'VOID' },
        }),
      )
    }
  }

  /**
   * Найти уже выданный промокод по ключу идемпотентности.
   *
   * Нужен вызывающему, чтобы отличить «выдавать нечего» от «уже выдано».
   * Без него повторное событие упирается в лимит на гостя — в тот самый
   * промокод, который сам же и создал, — и повтор выглядит как отказ.
   *
   * Возвращает `replayed: true` всегда: если строка нашлась, значит она уже
   * была, и это по определению повтор.
   */
  async findByIdempotencyKey(tenantId: string, idempotencyKey: string): Promise<GrantView | null> {
    return this.prisma.forTenant(tenantId, async (tx) => {
      const existing = await tx.offerGrant.findUnique({
        where: { nonce: idempotencyKey },
        select: { id: true, code: true, offerId: true, guestId: true, expiresAt: true },
      })

      return existing === null ? null : { ...existing, replayed: true }
    })
  }

  /**
   * Погашено ли этим чеком спецпредложение — чтобы баллы следом не списались. Номер чека
   * может нести попытку и гостя раздельного счёта: сверяем сам чек.
   */
  async specialUsedIn(tenantId: string, receiptId: string): Promise<boolean> {
    const base = receiptId.split(':')[0] ?? receiptId
    const used = await this.prisma.forTenant(tenantId, async (tx) =>
      tx.offerGrant.findMany({
        where: { tenantId, state: 'REDEEMED', redeemedReceiptId: base },
        select: { offer: { select: { reward: true } } },
      }),
    )

    return used.some((grant) => specialOf(grant.offer.reward) !== null)
  }

  /**
   * Погасить промокод на кассе.
   *
   * Возвращает погашенный промокод. Повторное погашение того же кода —
   * это GRANT_ALREADY_USED, а не молчаливый успех: касса обязана сказать
   * кассиру, что купон уже использован, иначе товар отдадут второй раз.
   */
  async redeem(input: RedeemGrantInput): Promise<GrantView> {
    const code = input.code.trim().toUpperCase()

    return this.prisma.forTenant(input.tenantId, async (tx) => {
      // Код уникален ВНУТРИ заведения (с 20.11.2026): тот же текст может жить у
      // соседа — промокод POSitive на две точки. Поэтому сначала свой, и только
      // не найдя — любой, чтобы отличить «нет такого кода» от «код чужого
      // заведения»: это разные подсказки кассиру. Политика RLS при этом всё
      // равно не отдаст чужую строку — значит чужой код здесь выглядит как
      // ненайденный. См. комментарий ниже.
      const select = {
        id: true,
        code: true,
        offerId: true,
        guestId: true,
        tenantId: true,
        state: true,
        startsAt: true,
        expiresAt: true,
        redeemedReceiptId: true,
        offer: { select: { schedule: true, reward: true } },
        tenant: { select: { timezone: true } },
      } as const
      const grant =
        (await tx.offerGrant.findFirst({ where: { tenantId: input.tenantId, code }, select })) ??
        (await tx.offerGrant.findFirst({ where: { code }, select }))

      if (grant === null) {
        // Под RLS сюда попадает и «кода нет вовсе», и «код чужого заведения»:
        // чужую строку политика не отдаёт. Отдельный GRANT_WRONG_TENANT
        // остаётся в перечне ошибок ради honest-контракта с кассой, но
        // достижим он только там, где чтение идёт без изоляции.
        throw new GrantRedeemError('GRANT_NOT_FOUND', 'Такого кода нет')
      }

      if (grant.tenantId !== input.tenantId) {
        throw new GrantRedeemError('GRANT_WRONG_TENANT', 'Код выдан другим заведением')
      }

      if (grant.state !== 'ISSUED') {
        // ПОВТОР ТОГО ЖЕ ЧЕКА — НЕ ОШИБКА, А ПЕРВЫЙ ОТВЕТ (железное правило 3).
        //
        // Проверяется здесь, до отказа, по той же причине, что и на проведении
        // чека: путь повтора не имеет права заново оценивать состояние,
        // которое изменил первый вызов. Иначе касса, переспросившая после
        // таймаута, получает «уже погашен» и не отдаёт гостю подарок.
        //
        // Сверяется именно чек, а не факт погашения вообще: чужой чек,
        // предъявивший тот же код, обязан получить отказ — это второй гость
        // с чужим кодом, а не повтор.
        if (
          grant.state === 'REDEEMED' &&
          typeof input.receiptId === 'string' &&
          input.receiptId !== '' &&
          grant.redeemedReceiptId === input.receiptId
        ) {
          return {
            id: grant.id,
            code: grant.code,
            offerId: grant.offerId,
            guestId: grant.guestId,
            expiresAt: grant.expiresAt,
            replayed: true,
          }
        }

        throw new GrantRedeemError(
          'GRANT_ALREADY_USED',
          grant.state === 'REDEEMED' ? 'Код уже погашен' : 'Код аннулирован',
        )
      }

      if (grant.expiresAt <= input.now) {
        throw new GrantRedeemError('GRANT_EXPIRED', 'Срок действия кода истёк')
      }

      if (grant.startsAt !== null && grant.startsAt > input.now) {
        throw new GrantRedeemError('GRANT_NOT_STARTED', 'Предложение ещё не началось')
      }

      if (!grantOpen(grant.offer, input.now, grant.tenant.timezone)) {
        throw new GrantRedeemError('GRANT_OUT_OF_WINDOW', 'Код действует в другой день или время')
      }

      // «Что-то одно» (владелец, 16.12.2026): спецпредложение не сочетается с баллами.
      // Первым это проверяет касса; здесь — чтобы правило держалось и у прежней её версии.
      if (
        typeof input.receiptId === 'string' &&
        specialOf(grant.offer.reward) !== null &&
        (await paidWithPoints(tx, input.tenantId, input.receiptId))
      ) {
        throw new GrantRedeemError(
          'GRANT_WITH_POINTS',
          'В этом чеке списаны баллы — спецпредложение с ними не сочетается',
        )
      }

      // ВОТ РАДИ ЭТОЙ СТРОКИ ВСЁ ОСТАЛЬНОЕ.
      //
      // Условие state = ISSUED стоит В САМОМ UPDATE, а не в проверке выше.
      // Проверки выше нужны, чтобы объяснить кассиру причину; гарантию даёт
      // только эта строка. Два кассира, пробившие код одновременно, оба
      // пройдут проверки — но обновит строку ровно один.
      const updated = await tx.offerGrant.updateMany({
        where: { id: grant.id, state: 'ISSUED' },
        data: {
          state: 'REDEEMED',
          redeemedAt: input.now,
          redeemedBy: input.redeemedBy ?? null,
          redeemedReceiptId: input.receiptId ?? null,
          redeemedBenefit: input.benefit ?? null,
          redeemedPaid: input.paidTotal ?? null,
        },
      })

      if (updated.count !== 1) {
        this.logger.warn(`Гонка на погашении кода: промокод ${grant.id} уже погашен`)
        throw new GrantRedeemError('GRANT_ALREADY_USED', 'Код уже погашен')
      }

      return {
        id: grant.id,
        code: grant.code,
        offerId: grant.offerId,
        guestId: grant.guestId,
        expiresAt: grant.expiresAt,
        // Здесь — всегда первое погашение: повтор того же чека вернулся выше.
        replayed: false,
      }
    })
  }
}

/** Лимиты акции за чек. Неразобранные — как отсутствующие: так же читает их движок кассы. */
export const issueLimits = (raw: unknown): { total: number | null; perGuest: number | null } => {
  const parsed = OfferLimits.safeParse(raw)

  return {
    total: (parsed.success ? parsed.data.totalQty : null) ?? null,
    perGuest: (parsed.success ? parsed.data.perGuestQty : null) ?? null,
  }
}

/** Награда спецпредложения из колонки акции; null — акция другая или не разбирается. */
export const specialOf = (reward: unknown): SpecialReward | null => {
  const parsed = OfferReward.safeParse(reward)

  return parsed.success ? specialReward(parsed.data) : null
}

/**
 * Списаны ли в этом чеке баллы. Касса POSitive дописывает к номеру чека попытку и гостя
 * раздельного счёта (`<чек>:1`, `<чек>:g2`) — для неё это один чек.
 */
const paidWithPoints = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
  receiptId: string,
): Promise<boolean> =>
  (await tx.ledgerEntry.count({
    where: {
      tenantId,
      type: 'REDEEM',
      refType: 'receipt',
      OR: [{ refId: receiptId }, { refId: { startsWith: `${receiptId}:` } }],
      reversedBy: { is: null },
    },
  })) > 0

/** Можно ли погасить сейчас: у спецпредложения — его дни и часы, у остальных — окно акции. */
export const grantOpen = (
  offer: { readonly reward: unknown; readonly schedule: unknown },
  at: Date,
  timezone: string,
): boolean => {
  const special = specialOf(offer.reward)

  return special === null
    ? withinWindow(offer.schedule, at)
    : specialOpen(special.use, at, timezone)
}

/**
 * Окно по времени суток из Offer.schedule.
 *
 * Расписания нет или окно не задано — считаем, что действует круглосуточно.
 * Отсутствие ограничения не должно превращаться в запрет: «завтрак с 8 до 11»
 * задаёт тот, кому это нужно, остальные акции работают весь день.
 *
 * Сравнение идёт по времени СЕРВЕРА, и это осознанное упрощение первой версии:
 * у заведения есть Tenant.timezone, и правильнее считать по нему. Пока все
 * заведения на Пхукете, разница нулевая; при выходе за пределы Таиланда это
 * место придётся починить, и лучше, чтобы оно было названо, чем найдено.
 */
export const withinWindow = (schedule: unknown, at: Date): boolean => {
  if (typeof schedule !== 'object' || schedule === null) {
    return true
  }

  const window = (schedule as Record<string, unknown>)['timeWindow']

  if (typeof window !== 'object' || window === null) {
    return true
  }

  const from = (window as Record<string, unknown>)['from']
  const to = (window as Record<string, unknown>)['to']

  if (typeof from !== 'string' || typeof to !== 'string') {
    return true
  }

  const minutes = at.getHours() * 60 + at.getMinutes()
  const start = parseMinutes(from)
  const end = parseMinutes(to)

  if (start === null || end === null) {
    return true
  }

  // Окно через полночь — «с 22:00 до 02:00» — это два отрезка, а не один.
  return start <= end ? minutes >= start && minutes <= end : minutes >= start || minutes <= end
}

const parseMinutes = (value: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())

  if (match === null) {
    return null
  }

  const hours = Number(match[1])
  const mins = Number(match[2])

  return hours <= 23 && mins <= 59 ? hours * 60 + mins : null
}
