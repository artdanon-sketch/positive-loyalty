import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  BroadcastAudience,
  certificateCost,
  CertificateOfferReward,
  offerTitle,
  SurveyOption,
  surveyMaxCost,
  surveyProblems,
  SurveyTexts,
} from '@positive/contracts'
import type {
  AdminSurvey,
  AdminSurveysList,
  CreateSurveyInput,
  SurveyFormOptions,
  SurveyGiftInput,
  SurveyLocale,
  SurveyPreview,
  SurveyPreviewInput,
  SurveyTestLink,
  UpdateSurveyInput,
} from '@positive/contracts'
import { z } from 'zod'

import { TenantContext } from '../common/tenant/tenant-context'
import { AuditService, type AuditAction, type AuditActorType } from '../core/audit.service'
import { ownerNetworkVenues } from '../core/owner-network'
import { PrismaService } from '../core/prisma.service'
import { promoLeft, termsOf } from '../core/promo-terms'
import type { Prisma, SurveyDelivery } from '../generated/prisma/client'
import { TelegramBotService } from '../identity/telegram-bot.service'
import { asTenant, type Tx } from '../surveys/survey-places'
import { surveyTestCode } from '../surveys/survey-test-code'
import { GuestReachService } from './guest-reach.service'

/**
 * Опросы в бэк-офисе: черновик, запуск, остановка. docs/02, раздел 5.22.
 *
 * ДОСТУП — ПО УЧАСТИЮ ЗАВЕДЕНИЯ. Менеджер и владелец без сети работают в своём заведении,
 * владелец сети — во всех своих. Опрос виден, если участвует хоть одно; менять его можно,
 * только если доступны ВСЕ: иначе менеджер одного переписал бы опрос соседнего.
 *
 * ЗАПУСК — ОДНА ТРАНЗАКЦИЯ: версия, которую видел владелец, сертификаты, список гостей.
 * Упало что-то одно — опрос остаётся черновиком, а не «запущен наполовину».
 */

/** Снимок гостей всей сети — дольше обычного запроса. */
const LAUNCH_TIMEOUT_MS = 30_000

interface Venue {
  readonly tenantId: string
  readonly brandName: string
}

const surveyInclude = {
  questions: { orderBy: { position: 'asc' } },
  tenants: { include: { giftOffer: { select: { id: true, reward: true, i18n: true } } } },
} satisfies Prisma.SurveyInclude

type SurveyRow = Prisma.SurveyGetPayload<{ include: typeof surveyInclude }>

interface Loaded {
  /** Ведущее заведение: под его контуром опрос меняется. */
  readonly leadId: string
  readonly view: AdminSurvey
  /** Доступны все заведения опроса. */
  readonly whole: boolean
}

interface Counts {
  willReceive: number
  sent: number
  started: number
  finished: number
  giftsIssued: number
  giftsPending: number
}

/** Почему гость в список попал или нет. Чем больше, тем лучше: в сети берём лучшее заведение. */
const STANDING = {
  OPTED_OUT: 0,
  CONTROL: 1,
  SKIPPED_NO_CHANNEL: 2,
  SKIPPED_FATIGUE: 3,
  PENDING: 4,
} as const
type Standing = keyof typeof STANDING

interface Candidate {
  readonly tenantId: string
  readonly standing: Standing
  readonly lastVisitAt: number
}

@Injectable()
export class SurveysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly guests: GuestReachService,
    private readonly bot: TelegramBotService,
  ) {}

  async list(): Promise<AdminSurveysList> {
    return { items: (await this.load(await this.scope())).map((item) => item.view) }
  }

  async one(id: string): Promise<AdminSurvey> {
    return (await this.find(id)).view
  }

  async options(): Promise<SurveyFormOptions> {
    const venues = await this.scope()
    return {
      canLaunch: isOwner(),
      venues: await Promise.all(
        venues.map((venue) =>
          this.prisma.forTenant(venue.tenantId, async (tx) => ({
            ...venue,
            certificates: (await liveCertificates(tx, venue.tenantId)).map(
              ({ id, title, cost, left }) => ({ id, title, cost, left }),
            ),
          })),
        ),
      ),
    }
  }

  async preview(input: SurveyPreviewInput): Promise<SurveyPreview> {
    const venues = await this.venuesOf(input.venueIds)
    const crowd = await this.prisma.$transaction(
      (tx) => this.crowd(tx, venues, input.audience, input.withGift),
      { timeout: LAUNCH_TIMEOUT_MS },
    )
    const of = (standing: Standing): number =>
      [...crowd.values()].filter((item) => item.standing === standing).length

    return {
      found: crowd.size,
      willReceive: of('PENDING'),
      tired: of('SKIPPED_FATIGUE'),
      unreachable: of('SKIPPED_NO_CHANNEL'),
      optedOut: of('OPTED_OUT'),
      control: of('CONTROL'),
    }
  }

  async create(input: CreateSurveyInput, copiedFromId: string | null = null): Promise<AdminSurvey> {
    const { tenantId, actorId } = TenantContext.getOrThrow()
    const venues = await this.venuesOf(input.venueIds)

    const id = await this.prisma.$transaction(async (tx) => {
      await asTenant(tx, tenantId)
      const survey = await tx.survey.create({
        data: { ...draftColumns(input), tenantId, createdBy: actorId, copiedFromId },
        select: { id: true },
      })
      await writeContents(tx, tenantId, survey.id, input, venues)
      await this.record(tx, 'SURVEY_SAVED', tenantId, survey.id, { title: input.title })
      return survey.id
    })

    return this.one(id)
  }

  async update(id: string, { version, ...input }: UpdateSurveyInput): Promise<AdminSurvey> {
    const { leadId, view } = await this.findWhole(id)
    const venues = await this.venuesOf(input.venueIds)

    await this.prisma.$transaction(async (tx) => {
      await asTenant(tx, leadId)
      const written = await tx.survey.updateMany({
        where: { id, status: 'DRAFT', version },
        data: { ...draftColumns(input), version: { increment: 1 } },
      })
      if (written.count === 0) {
        throw changed()
      }
      await tx.surveyQuestion.deleteMany({ where: { surveyId: id } })
      for (const venue of view.venues) {
        await asTenant(tx, venue.tenantId)
        await tx.surveyTenant.deleteMany({ where: { surveyId: id, tenantId: venue.tenantId } })
      }
      await writeContents(tx, leadId, id, input, venues)
      await this.record(tx, 'SURVEY_SAVED', leadId, id, { title: input.title })
    })

    return this.one(id)
  }

  /** Вопросы, гости и подарок — те же; даты и ответы — нет. */
  async copy(id: string): Promise<AdminSurvey> {
    const { view } = await this.findWhole(id)

    return this.create(
      {
        title: view.title,
        sourceLocale: view.sourceLocale,
        questions: view.questions,
        venueIds: view.venues.map((venue) => venue.tenantId),
        audience: view.audience,
        sendMode: 'NOW',
        startsAt: null,
        endsAt: null,
        gift: view.gift,
        giftsOver: view.giftsOver,
      },
      id,
    )
  }

  async launch(id: string, version: number): Promise<AdminSurvey> {
    const { leadId, view } = await this.findWhole(id)

    // Второе нажатие, ответ на первое потерялся: опрос уже идёт — это и есть успех.
    if (view.status !== 'DRAFT' && view.version === version) {
      return view
    }
    if (view.status !== 'DRAFT' || view.version !== version) {
      throw changed()
    }

    const now = new Date()
    const venueIds = view.venues.map((venue) => venue.tenantId)
    const problems = surveyProblems({ ...view, venueIds }, now)
    if (problems.length > 0) {
      throw notReady(problems)
    }

    const starts = view.sendMode === 'AT' && view.startsAt !== null ? new Date(view.startsAt) : now
    const later = starts > now

    await this.prisma.$transaction(
      async (tx) => {
        await asTenant(tx, leadId)
        const claimed = await tx.survey.updateMany({
          where: { id, status: 'DRAFT', version },
          data: {
            status: later ? 'SCHEDULED' : 'RUNNING',
            startsAt: later ? starts : now,
            launchedAt: now,
            launchedBy: TenantContext.getOrThrow().actorId,
          },
        })
        if (claimed.count === 0) {
          throw changed()
        }

        await assertCertificates(tx, view.gift)
        await this.invite(tx, view)

        for (const tenantId of venueIds) {
          await asTenant(tx, tenantId)
          await this.record(tx, 'SURVEY_LAUNCHED', tenantId, id, {
            title: view.title,
            gift: view.gift,
            maxCost: view.maxCost,
            endsAt: view.endsAt,
          })
        }
      },
      { timeout: LAUNCH_TIMEOUT_MS },
    )

    return this.one(id)
  }

  /**
   * «Отправить себе на пробу»: ссылка на бота, который пришлёт опрос открывшему. Срок и подарок
   * пробе не мешают — проверяем только вопросы.
   */
  async test(id: string): Promise<SurveyTestLink> {
    const { view } = await this.find(id)
    const venueIds = view.venues.map((venue) => venue.tenantId)
    const problems = surveyProblems({ ...view, venueIds }, new Date()).filter(
      ({ code, question }) => code === 'NO_QUESTIONS' || question !== undefined,
    )
    if (problems.length > 0) {
      throw notReady(problems)
    }

    const bot = await this.bot.usernameOrNull()
    if (bot === null) {
      throw new ServiceUnavailableException({
        error: { code: 'TELEGRAM_OFF', message: 'Бот Telegram сейчас не отвечает' },
      })
    }
    const { tenantId } = TenantContext.getOrThrow()
    const { code, expiresAt } = surveyTestCode(
      venueIds.includes(tenantId) ? tenantId : (venueIds[0] ?? tenantId),
      id,
      new Date(),
    )
    return { url: `https://t.me/${bot}?start=${code}`, expiresAt: expiresAt.toISOString() }
  }

  /** Повторная остановка — не ошибка. */
  async stop(id: string): Promise<AdminSurvey> {
    return this.steer(id, 'SURVEY_STOPPED', { status: 'STOPPED', closedAt: new Date() })
  }

  async extend(id: string, endsAt: string): Promise<AdminSurvey> {
    const { view } = await this.findWhole(id)
    if (Date.parse(endsAt) <= Math.max(Date.now(), Date.parse(view.startsAt ?? ''))) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Этот срок уже прошёл' },
      })
    }
    return this.steer(id, 'SURVEY_EXTENDED', { endsAt: new Date(endsAt) })
  }

  /** Единственное, что меняется у запущенного: конец. */
  private async steer(
    id: string,
    action: AuditAction,
    data: Prisma.SurveyUpdateManyMutationInput,
  ): Promise<AdminSurvey> {
    const { leadId, view } = await this.findWhole(id)

    await this.prisma.$transaction(async (tx) => {
      await asTenant(tx, leadId)
      const { count } = await tx.survey.updateMany({
        where: { id, status: { in: ['SCHEDULED', 'RUNNING'] } },
        data,
      })
      if (count === 0) {
        if (action === 'SURVEY_STOPPED' && view.status !== 'DRAFT') {
          return
        }
        throw changed()
      }
      for (const { tenantId } of view.venues) {
        await asTenant(tx, tenantId)
        await this.record(tx, action, tenantId, id, {
          title: view.title,
          endsAt: data.endsAt instanceof Date ? data.endsAt.toISOString() : view.endsAt,
        })
      }
    })

    return this.one(id)
  }

  /** Список гостей фиксируется при запуске: «найдём 312» и «пригласили 312» — одно число. */
  private async invite(tx: Tx, view: AdminSurvey): Promise<void> {
    const crowd = await this.crowd(tx, view.venues, view.audience, view.gift !== null)
    const invited = [...crowd].flatMap(([guestId, { tenantId, standing }]) =>
      standing === 'OPTED_OUT' || standing === 'CONTROL'
        ? []
        : [{ surveyId: view.id, tenantId, guestId, delivery: standing satisfies SurveyDelivery }],
    )
    if (invited.length === 0) {
      throw new BadRequestException({
        error: { code: 'SURVEY_NOBODY', message: 'Под эти условия не подходит ни один гость' },
      })
    }

    for (const { tenantId } of view.venues) {
      await asTenant(tx, tenantId)
      await tx.surveyRecipient.createMany({
        data: invited.filter((row) => row.tenantId === tenantId),
      })
    }
  }

  /**
   * Гости всех заведений без повторов. Ходит в два заведения — спросит одно: то, откуда
   * сообщение дойдёт, а при равных — где был позже.
   */
  private async crowd(
    tx: Tx,
    venues: readonly Venue[],
    audience: BroadcastAudience,
    withGift: boolean,
  ): Promise<Map<string, Candidate>> {
    const crowd = new Map<string, Candidate>()

    for (const { tenantId } of venues) {
      await asTenant(tx, tenantId)
      const { memberships, reachable, tired } = await this.guests.reach(tx, tenantId, audience)
      const guestId = { in: memberships.map((membership) => membership.guestId) }
      const silent = new Set([
        ...(
          await tx.guest.findMany({
            where: { id: guestId, surveysOptOut: true },
            select: { id: true },
          })
        ).map((guest) => guest.id),
        // Остановил переписку с заведением — вопросов от него тоже не ждёт.
        ...(
          await tx.guestDialog.findMany({
            where: { tenantId, guestId, stoppedAt: { not: null } },
            select: { guestId: true },
          })
        ).map((dialog) => dialog.guestId),
      ])

      const standingOf = (guest: string, control: boolean): Standing => {
        if (silent.has(guest)) return 'OPTED_OUT'
        // Подарков контрольная группа не получает: обещание было бы пустым.
        if (withGift && control) return 'CONTROL'
        if (tired.has(guest)) return 'SKIPPED_FATIGUE'
        return reachable.has(guest) ? 'PENDING' : 'SKIPPED_NO_CHANNEL'
      }

      for (const membership of memberships) {
        // Влитая карта — оболочка: её гость в списке уже есть под основной.
        if (membership.mergedIntoId !== null) {
          continue
        }
        const next: Candidate = {
          tenantId,
          standing: standingOf(membership.guestId, membership.isControlGroup),
          lastVisitAt: membership.lastVisitAt?.getTime() ?? 0,
        }
        const known = crowd.get(membership.guestId)
        const gain =
          known === undefined
            ? 1
            : STANDING[next.standing] - STANDING[known.standing] ||
              next.lastVisitAt - known.lastVisitAt
        if (gain > 0) {
          crowd.set(membership.guestId, next)
        }
      }
    }

    return crowd
  }

  /** Заведения спрашивающего. Сеть — у владельца, вошедшего из POSik; остальным — открытое. */
  private async scope(): Promise<Venue[]> {
    const { tenantId, actorId, posOwnerId = null } = TenantContext.getOrThrow()
    const network =
      isOwner() && actorId !== null
        ? await ownerNetworkVenues(this.prisma, { tenantId, staffId: actorId, posOwnerId })
        : []
    if (network.length > 0) {
      return network.map((venue) => ({ tenantId: venue.tenantId, brandName: venue.brandName }))
    }

    const { brandName } = await this.prisma.forTenant(tenantId, (tx) =>
      tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { brandName: true } }),
    )
    return [{ tenantId, brandName }]
  }

  /** Названные заведения — только из своих. Чужое не отличить от несуществующего. */
  private async venuesOf(ids: readonly string[]): Promise<Venue[]> {
    const scope = await this.scope()
    return ids.map((id) => {
      const venue = scope.find((item) => item.tenantId === id)
      if (venue === undefined) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Заведение не найдено' },
        })
      }
      return venue
    })
  }

  private async find(id: string): Promise<Loaded> {
    const [found] = await this.load(await this.scope(), id)
    if (found === undefined) {
      throw new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Опрос не найден' } })
    }
    return found
  }

  private async findWhole(id: string): Promise<Loaded> {
    const found = await this.find(id)
    if (!found.whole) {
      throw new ForbiddenException({
        error: {
          code: 'SURVEY_OTHER_VENUES',
          message: 'В опросе участвуют и другие заведения — менять его может их владелец',
        },
      })
    }
    return found
  }

  /** Собрать опросы по заведениям: каждое показывает только своё участие и свои ответы. */
  private async load(scope: readonly Venue[], id?: string): Promise<Loaded[]> {
    const rows = new Map<string, SurveyRow>()
    const venues = new Map<string, Venue[]>()
    const totals = new Map<string, Counts>()

    for (const venue of scope) {
      const { tenantId } = venue
      const part = await this.prisma.forTenant(tenantId, async (tx) => {
        const surveys = await tx.survey.findMany({
          where: { tenants: { some: { tenantId } }, ...(id === undefined ? {} : { id }) },
          include: surveyInclude,
        })
        return { surveys, counts: await countsOf(tx, tenantId, surveys) }
      })

      for (const survey of part.surveys) {
        const known = rows.get(survey.id)
        rows.set(survey.id, {
          ...survey,
          tenants: [...(known?.tenants ?? []), ...survey.tenants],
        })
        venues.set(survey.id, [...(venues.get(survey.id) ?? []), venue])
        totals.set(survey.id, sum(totals.get(survey.id), part.counts(survey.id)))
      }
    }

    const offers = await this.dishPrices(rows)

    return [...rows.values()]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .map((row) => {
        const seen = venues.get(row.id) ?? []
        const whole = seen.length === row.venuesTotal
        return {
          leadId: row.tenantId,
          whole,
          view: viewOf(row, seen, whole, sum(undefined, totals.get(row.id) ?? ZERO), offers),
        }
      })
  }

  /** Цена блюд из сертификатов «блюдо в подарок» — по витрине их заведения. */
  private async dishPrices(rows: ReadonlyMap<string, SurveyRow>): Promise<Map<string, number>> {
    const wanted = new Map<string, string[]>()
    for (const row of rows.values()) {
      for (const { tenantId, giftOffer } of row.tenants) {
        const item = dishOf(giftOffer?.reward)
        if (item !== undefined) {
          wanted.set(tenantId, [...(wanted.get(tenantId) ?? []), item])
        }
      }
    }

    const prices = new Map<string, number>()
    for (const [tenantId, ids] of wanted) {
      await this.prisma.forTenant(tenantId, async (tx) => {
        for (const [key, price] of await pricesOf(tx, tenantId, ids)) {
          prices.set(key, price)
        }
      })
    }
    return prices
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    tenantId: string,
    entityId: string,
    newValue: Prisma.InputJsonObject,
  ): Promise<void> {
    const { actorId, role } = TenantContext.getOrThrow()
    await this.audit.writeIn(tx, {
      action,
      actorType: (role ?? 'OWNER') as AuditActorType,
      actorId,
      tenantId,
      entityType: 'Survey',
      entityId,
      newValue,
    })
  }
}

const isOwner = (): boolean => TenantContext.getOrThrow().role === 'OWNER'

const notReady = (problems: ReturnType<typeof surveyProblems>): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'SURVEY_NOT_READY',
      message: 'Опрос заполнен не до конца',
      details: { problems },
    },
  })

const changed = (): ConflictException =>
  new ConflictException({
    error: {
      code: 'SURVEY_CHANGED',
      message: 'Опрос за это время изменили или запустили — откройте его заново',
    },
  })

const draftColumns = (input: CreateSurveyInput) => ({
  title: input.title,
  venuesTotal: input.venueIds.length,
  sourceLocale: input.sourceLocale,
  audience: input.audience,
  sendMode: input.sendMode,
  startsAt: input.sendMode === 'NOW' || input.startsAt === null ? null : new Date(input.startsAt),
  endsAt: input.endsAt === null ? null : new Date(input.endsAt),
  giftPoints: input.gift?.kind === 'POINTS' ? input.gift.amount : null,
  giftLimit: input.gift?.limit ?? null,
  giftsOver: input.giftsOver,
})

/** Вопросы и участники черновика. Сертификат — только своего заведения. */
const writeContents = async (
  tx: Tx,
  leadId: string,
  surveyId: string,
  input: CreateSurveyInput,
  venues: readonly Venue[],
): Promise<void> => {
  await asTenant(tx, leadId)
  await tx.surveyQuestion.createMany({
    data: input.questions.map((question, position) => ({ ...question, surveyId, position })),
  })

  for (const { tenantId } of venues) {
    await asTenant(tx, tenantId)
    const giftOfferId = certificateFor(input.gift, tenantId)
    if (
      giftOfferId !== null &&
      (await tx.offer.count({ where: { id: giftOfferId, tenantId, type: 'GIFT_CARD' } })) === 0
    ) {
      throw certificateMissing()
    }
    await tx.surveyTenant.create({ data: { surveyId, tenantId, giftOfferId } })
  }
}

const certificateFor = (gift: SurveyGiftInput | null, tenantId: string): string | null =>
  gift?.kind === 'CERTIFICATE'
    ? (gift.certificates.find((item) => item.tenantId === tenantId)?.certificateId ?? null)
    : null

const certificateMissing = (): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'CERTIFICATE_NOT_FOUND',
      message: 'Сертификат не найден или выключен — выберите включённый',
    },
  })

/** Перед запуском: сертификаты включены, и каждого хватит на весь предел опроса. */
const assertCertificates = async (tx: Tx, gift: SurveyGiftInput | null): Promise<void> => {
  if (gift?.kind !== 'CERTIFICATE') {
    return
  }
  for (const { tenantId, certificateId } of gift.certificates) {
    await asTenant(tx, tenantId)
    const live = (await liveCertificates(tx, tenantId)).find((item) => item.id === certificateId)
    if (live === undefined) {
      throw certificateMissing()
    }
    if (live.left !== null && live.left < gift.limit) {
      throw new BadRequestException({
        error: {
          code: 'CERTIFICATES_NOT_ENOUGH',
          message: `Сертификатов «${live.title}» осталось ${String(live.left)} — меньше, чем подарков в опросе`,
          details: { left: live.left },
        },
      })
    }
  }
}

/** Включённые сертификаты заведения: во сколько обходятся и сколько осталось. */
const liveCertificates = async (tx: Tx, tenantId: string) => {
  const offers = await tx.offer.findMany({
    where: { tenantId, type: 'GIFT_CARD', status: 'LIVE' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, i18n: true, reward: true, schedule: true, limits: true },
  })
  const issued = await tx.offerGrant.groupBy({
    by: ['offerId'],
    where: { tenantId, offerId: { in: offers.map((offer) => offer.id) } },
    _count: { _all: true },
  })
  const prices = await pricesOf(
    tx,
    tenantId,
    offers.flatMap((offer) => dishOf(offer.reward) ?? []),
  )

  return offers.flatMap((offer) => {
    const cost = costOf(offer.reward, prices)
    return cost === undefined
      ? []
      : [
          {
            id: offer.id,
            title: offerTitle(offer.i18n, 'ru') ?? '',
            cost,
            left: promoLeft(
              termsOf(offer.schedule, offer.limits),
              issued.find((row) => row.offerId === offer.id)?._count._all ?? 0,
            ),
          },
        ]
  })
}

const dishOf = (reward: unknown): string | undefined => {
  const parsed = CertificateOfferReward.safeParse(reward)
  return parsed.success && parsed.data.value.kind === 'FREE_ITEM'
    ? parsed.data.value.catalogItemId
    : undefined
}

/** Стоимость сертификата. null — не указана, undefined — награда неразборчива. */
const costOf = (
  reward: unknown,
  prices: ReadonlyMap<string, number>,
): number | null | undefined => {
  const parsed = CertificateOfferReward.safeParse(reward)
  return parsed.success
    ? certificateCost(parsed.data.value, prices.get(dishOf(reward) ?? '') ?? null)
    : undefined
}

const pricesOf = async (
  tx: Tx,
  tenantId: string,
  ids: readonly string[],
): Promise<Map<string, number>> => {
  if (ids.length === 0) {
    return new Map()
  }
  const items = await tx.catalogItem.findMany({
    where: { tenantId, id: { in: [...ids] } },
    select: { id: true, priceMinor: true },
  })
  return new Map(
    items.flatMap((item) => (item.priceMinor === null ? [] : [[item.id, item.priceMinor]])),
  )
}

const ZERO: Counts = {
  willReceive: 0,
  sent: 0,
  started: 0,
  finished: 0,
  giftsIssued: 0,
  giftsPending: 0,
}

const sum = (a: Counts = ZERO, b: Counts): Counts => ({
  willReceive: a.willReceive + b.willReceive,
  sent: a.sent + b.sent,
  started: a.started + b.started,
  finished: a.finished + b.finished,
  giftsIssued: a.giftsIssued + b.giftsIssued,
  giftsPending: a.giftsPending + b.giftsPending,
})

/** Числа одного заведения сразу по всем его опросам. */
const countsOf = async (
  tx: Tx,
  tenantId: string,
  surveys: readonly { readonly id: string }[],
): Promise<(surveyId: string) => Counts> => {
  const where = { tenantId, surveyId: { in: surveys.map((survey) => survey.id) } }
  const live = { ...where, slot: 'LIVE', startedAt: { not: null } }
  const [deliveries, started, finished, gifts] = await Promise.all([
    tx.surveyRecipient.groupBy({ by: ['surveyId', 'delivery'], where, _count: { _all: true } }),
    tx.surveyResponse.groupBy({ by: ['surveyId'], where: live, _count: { _all: true } }),
    tx.surveyResponse.groupBy({
      by: ['surveyId'],
      where: { ...live, finishedAt: { not: null } },
      _count: { _all: true },
    }),
    // Подарки — и у дублей после слияния карт: выданное дважды выдано дважды.
    tx.surveyResponse.groupBy({ by: ['surveyId', 'giftState'], where, _count: { _all: true } }),
  ])

  const total = (
    rows: ReadonlyArray<{ surveyId: string; _count: { _all: number } }>,
    surveyId: string,
  ): number =>
    rows
      .filter((row) => row.surveyId === surveyId)
      .reduce((result, row) => result + row._count._all, 0)

  return (surveyId) => ({
    willReceive: total(
      deliveries.filter((row) => ['PENDING', 'SENT', 'FAILED'].includes(row.delivery)),
      surveyId,
    ),
    sent: total(
      deliveries.filter((row) => row.delivery === 'SENT'),
      surveyId,
    ),
    started: total(started, surveyId),
    finished: total(finished, surveyId),
    giftsIssued: total(
      gifts.filter((row) => row.giftState === 'ISSUED'),
      surveyId,
    ),
    giftsPending: total(
      gifts.filter((row) => row.giftState === 'PENDING' || row.giftState === 'ISSUING'),
      surveyId,
    ),
  })
}

const Options = z.array(SurveyOption)

const giftOf = (row: SurveyRow): SurveyGiftInput | null => {
  if (row.giftLimit === null) {
    return null
  }
  return row.giftPoints === null
    ? {
        kind: 'CERTIFICATE',
        limit: row.giftLimit,
        certificates: row.tenants.flatMap(({ tenantId, giftOfferId }) =>
          giftOfferId === null ? [] : [{ tenantId, certificateId: giftOfferId }],
        ),
      }
    : { kind: 'POINTS', limit: row.giftLimit, amount: row.giftPoints }
}

const viewOf = (
  row: SurveyRow,
  venues: readonly Venue[],
  whole: boolean,
  counts: Counts,
  prices: ReadonlyMap<string, number>,
): AdminSurvey => {
  const gift = giftOf(row)
  const rewards = row.tenants.flatMap(({ giftOffer }) => (giftOffer === null ? [] : [giftOffer]))
  const costs =
    gift?.kind === 'POINTS'
      ? [gift.amount]
      : rewards.map((offer) => costOf(offer.reward, prices) ?? null)

  return {
    id: row.id,
    title: row.title,
    status: row.status,
    version: row.version,
    sourceLocale: row.sourceLocale as SurveyLocale,
    questions: row.questions.map((question) => ({
      kind: question.kind,
      allowOwn: question.allowOwn,
      texts: SurveyTexts.parse(question.texts),
      options: Options.parse(question.options),
    })),
    venues: [...venues],
    audience: BroadcastAudience.parse(row.audience),
    sendMode: row.sendMode === 'AT' ? 'AT' : 'NOW',
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    gift,
    // У каждого заведения свой сертификат: разные названия — через запятую.
    giftTitle:
      [...new Set(rewards.map((reward) => offerTitle(reward.i18n, 'ru') ?? '—'))].join(', ') ||
      null,
    maxCost: gift === null ? null : surveyMaxCost(gift.limit, costs),
    giftsOver: row.giftsOver,
    createdAt: row.createdAt.toISOString(),
    launchedAt: row.launchedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    counts,
    can: {
      edit: whole && row.status === 'DRAFT',
      launch: whole && isOwner() && row.status === 'DRAFT',
      stop: whole && isOwner() && (row.status === 'SCHEDULED' || row.status === 'RUNNING'),
      copy: whole,
    },
  }
}
