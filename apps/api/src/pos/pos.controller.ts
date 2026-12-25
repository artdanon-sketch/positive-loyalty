import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import {
  cardCodeFromPhone,
  GuestCardCode,
  CommitInput,
  PosGrantCode,
  PosGuestGrantsQuery,
  PutPosGrantInput,
  PutReceiptDishesInput,
  UnredeemGrantInput,
  PosGuestQuery,
  PosTagInput,
  RedeemRewardInput,
  PosRefundInput,
  PosVoidInput,
  PreviewInput,
  RedeemGrantInput,
  PosHistory,
  PosHistoryQuery,
  PosInvite,
  PosMe,
  PosRewardsQuery,
  RedeemRewardVoidInput,
} from '@positive/contracts'
import type {
  CommitResult,
  PutPosGrantResult,
  PutReceiptDishesResult,
  PosGuestGrants,
  UnredeemGrantResult,
  VoidPosGrantResult,
  PosConfig,
  PosGuest,
  PosPromoGuest,
  PosRefundResult,
  PosVoidResult,
  PreviewResult,
  PosCatalog,
  PosRewards,
  RedeemGrantResult,
  RedeemRewardResult,
  RedeemRewardVoidResult,
  SaleKind,
} from '@positive/contracts'

import { Roles } from '../common/tenant/roles.decorator'

import { LOOKUP_INPUT_INVALID } from './guest-lookup-messages'
import { PosAppService } from './pos-app.service'
import { PosDishesService } from './pos-dishes.service'
import { PosGrantsService } from './pos-grants.service'
import { PosService } from './pos.service'

/**
 * API кассы. docs/02, раздел 3.
 *
 * Доступно кассиру, менеджеру и владельцу: за кассу встают все трое.
 * Бэк-офис при этом кассиру закрыт — права разные, и это не симметрично.
 * `POS_LINK` — сервер кассы POSitive POS, у него чек пробит, а не введён руками.
 */
@ApiTags('pos')
@Controller('pos')
@Roles('CASHIER', 'MANAGER', 'OWNER', 'POS_LINK')
export class PosController {
  constructor(
    private readonly posService: PosService,
    private readonly posApp: PosAppService,
    private readonly posDishes: PosDishesService,
    private readonly posGrants: PosGrantsService,
  ) {}

  @Get('config')
  @ApiOperation({ summary: 'Правила кассы заведения' })
  @ApiOkResponse({ description: 'Что касса обязана знать до ввода суммы' })
  async config(): Promise<PosConfig> {
    return this.posService.config()
  }

  @Get('sale-kinds')
  @ApiOperation({
    summary: 'Виды продаж заведения',
    description:
      'Только включённые: выключенный вид остаётся в истории, но выбирать его нельзя. ' +
      'Пустой список — норма: справочник ведут не все заведения.',
  })
  @ApiOkResponse({ description: 'Что можно выбрать при проведении чека' })
  async saleKinds(): Promise<SaleKind[]> {
    return this.posService.saleKinds()
  }

  @Get('guest')
  @ApiOperation({
    summary: 'Найти гостя на кассе',
    description:
      'По телефону — только гостя, у которого уже есть участие в этом заведении. ' +
      'Гость, впервые пришедший сюда, показывает карту: QR (token) или шесть цифр под ним ' +
      '(code; касса POSitive присылает их как phone=+NNNNNN) — участие оформляется сразу. ' +
      'Код одноразовый: удачная находка его гасит и пишется в AuditLog. ' +
      'По участию (membershipId) — заказ с сайта: тот же гость, если он участник и здесь.',
  })
  @ApiOkResponse({ description: 'Гость, его баллы и статус в этом заведении' })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED — не ровно один из token/phone/code/membershipId; MANUAL_ENTRY_DISABLED; ' +
      'RATE_LIMITED — слишком много неверных кодов карты (на заведение или на весь API)',
  })
  @ApiNotFoundResponse({
    description: 'Гость не найден, QR не читается, код карты неверен, погашен или истёк',
  })
  async findGuest(@Query() query: Record<string, unknown>): Promise<PosGuest> {
    const parsed = PosGuestQuery.safeParse(query)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          // Не тот ввод в поле гостя — кассиру нужны слова, а не имена полей.
          message: parsed.error.issues.some((issue) =>
            ['phone', 'code'].includes(String(issue.path[0])),
          )
            ? LOOKUP_INPUT_INVALID
            : 'Укажите одно из: token, phone, code или membershipId',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    const { token, phone, code, membershipId } = parsed.data

    if (membershipId !== undefined) {
      return this.posService.findGuestByMembership(membershipId)
    }

    // Шесть цифр из QR гостевого приложения — код карты, а не подписанный токен.
    if (token !== undefined && !GuestCardCode.safeParse(token).success) {
      return this.posService.findGuestByQrToken(token)
    }

    // Касса POSitive шлёт код карты как «телефон» (+482173) — см. cardCodeFromPhone.
    const cardCode = token ?? code ?? (phone === undefined ? null : cardCodeFromPhone(phone))

    if (cardCode !== null) {
      return this.posService.findGuestByCardCode(cardCode)
    }

    return this.posService.findGuestByPhone(phone as string)
  }

  @Get('guest/promo-ref')
  @Roles('POS_LINK')
  @ApiOperation({
    summary: 'Чьи промокоды искать после скана карты',
    description:
      'Сервер кассы POSitive: гость, слитые с ним карты, телефон и его участия в этой сети. ' +
      'Кассиру телефон не показывается — роль только у связки.',
  })
  @ApiOkResponse({ description: 'Номера гостя для поиска его промокодов' })
  @ApiNotFoundResponse({ description: 'Нет такого участника в этом заведении' })
  async promoGuest(@Query('membershipId') membershipId: string): Promise<PosPromoGuest> {
    return this.posService.promoGuest(String(membershipId ?? ''))
  }

  @Post('guest/:membershipId/tags')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Повесить гостю тег',
    description:
      'Только из справочника заведения и только если владелец разрешил теги на кассе. ' +
      'Повтор ничего не меняет.',
  })
  @ApiOkResponse({ description: 'Теги гостя после добавления' })
  @ApiForbiddenResponse({ description: 'Теги на кассе выключены в настройках' })
  @ApiNotFoundResponse({ description: 'Нет такого гостя или тега' })
  async addTag(
    @Param('membershipId') membershipId: string,
    @Body() body: unknown,
  ): Promise<PosGuest['tags']> {
    const parsed = PosTagInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.addTag(membershipId, parsed.data.tagId)
  }

  @Get('rewards')
  @ApiOperation({
    summary: 'Награды за баллы для гостя на кассе',
    description:
      'Позиции витрины с ценой в баллах и признак «хватает» по балансу гостя в этом заведении.',
  })
  @ApiOkResponse({ description: 'Баланс гостя и награды в порядке владельца' })
  @ApiBadRequestResponse({ description: 'Не указан или неверен membershipId' })
  @ApiNotFoundResponse({ description: 'Гость не участвует в программе этого заведения' })
  @ApiForbiddenResponse({ description: 'Нет роли кассы' })
  async rewards(@Query() query: Record<string, unknown>): Promise<PosRewards> {
    const parsed = PosRewardsQuery.safeParse(query)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Укажите участие гостя',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.rewards(parsed.data.membershipId)
  }

  @Get('rewards/catalog')
  @ApiOperation({
    summary: 'Витрина наград заведения без гостя',
    description: 'Бэк-офису кассы — один раз связать награду с блюдом меню.',
  })
  @ApiOkResponse({
    description:
      'Позиции с ценой в баллах в порядке владельца; с all=1 — все позиции витрины, ' +
      'цена в баллах может быть null (их дарят спецпредложением)',
  })
  async catalog(@Query('all') all?: string): Promise<PosCatalog> {
    return this.posService.catalog(all === '1')
  }

  @Post('rewards/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Отменить выданную награду',
    description:
      'Возвращает гостю баллы выдачи с этим redemptionId. Повтор ничего не делает второй раз; ' +
      'выдачи не было — found: false.',
  })
  @ApiOkResponse({ description: 'Баллы возвращены или выдачи не было' })
  async voidReward(@Body() body: unknown): Promise<RedeemRewardVoidResult> {
    const parsed = RedeemRewardVoidInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Укажите номер выдачи',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.voidReward(parsed.data.redemptionId)
  }

  @Post('rewards/redeem')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Выдать награду из каталога за баллы',
    description:
      'Списывает цену позиции в баллах. Повтор с тем же redemptionId ничего не списывает ' +
      'второй раз.',
  })
  @ApiOkResponse({ description: 'Награда выдана, баллы списаны' })
  @ApiNotFoundResponse({ description: 'Позиции нет на витрине' })
  async redeemReward(@Body() body: unknown): Promise<RedeemRewardResult> {
    const parsed = RedeemRewardInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.redeemReward(parsed.data)
  }

  @Post('transactions/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Предрасчёт чека',
    description: 'Ничего не меняет. Считает списание и начисление по настройкам программы.',
  })
  async preview(@Body() body: unknown): Promise<PreviewResult> {
    const parsed = PreviewInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.preview(parsed.data)
  }

  @Post('transactions/commit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Провести чек',
    description:
      'Идемпотентно по receiptId: повтор того же чека возвращает первый результат, ' +
      'а не создаёт вторую операцию.',
  })
  async commit(@Body() body: unknown): Promise<CommitResult> {
    const parsed = CommitInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.commit(parsed.data)
  }

  /**
   * Промокод POSitive — гостю в кошелёк: положить или обновить по коду (срок,
   * название, гость). Связка кассы и владелец; кассиру и менеджеру нельзя —
   * промокод создают в POSitive, а не у стойки. PUT идемпотентен сам по себе.
   */
  @Put('grants/:code')
  @Roles('POS_LINK', 'OWNER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Положить или обновить промокод POSitive в кошельке гостя',
    description:
      'Код и срок задаёт POSitive. Гость ищется по телефону среди участников заведения. ' +
      'Снятый код возвращается в кошелёк, погашенный — нет.',
  })
  @ApiNotFoundResponse({ description: 'Гость с этим телефоном не участник заведения' })
  @ApiConflictResponse({ description: 'Код занят подарком самой BonusOK или уже погашен' })
  async putPosGrant(
    @Param('code') rawCode: string,
    @Body() body: unknown,
  ): Promise<PutPosGrantResult> {
    const code = this.grantCode(rawCode)
    const parsed = PutPosGrantInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posGrants.put(code, parsed.data)
  }

  /** Снять промокод POSitive из кошелька. Погашенный не трогает; повтор безопасен. */
  @Post('grants/:code/void')
  @Roles('POS_LINK', 'OWNER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Аннулировать промокод POSitive' })
  @ApiNotFoundResponse({ description: 'Промокода POSitive с таким кодом в заведении нет' })
  async voidPosGrant(@Param('code') rawCode: string): Promise<VoidPosGrantResult> {
    return this.posGrants.void(this.grantCode(rawCode))
  }

  /**
   * Живые подарки гостя для кассы POSitive: по участию (найденный гость) или по
   * коду (гость назвал код). Зеркал промокодов POSitive здесь нет — их касса
   * гасит как свои. Гасится тем же `grants/redeem`, возвращается `grants/:code/unredeem`.
   */
  @Get('grants')
  @ApiOperation({ summary: 'Живые подарки гостя для кассы' })
  @ApiOkResponse({ description: 'Подарки и что каждый даёт на кассе' })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED — нужен ровно один из membershipId или code',
  })
  async guestGrants(@Query() query: Record<string, string>): Promise<PosGuestGrants> {
    const parsed = PosGuestGrantsQuery.safeParse(query)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Укажите membershipId или code' },
      })
    }

    return this.posGrants.listForTill(parsed.data)
  }

  /**
   * Вернуть подарок, погашенный этим чеком: чек не записался, отменён или
   * возвращён. Связка кассы, менеджер и владелец; кассиру — нет: возврат
   * подарка без чека — это подарок второй раз.
   */
  @Post('grants/:code/unredeem')
  @Roles('POS_LINK', 'MANAGER', 'OWNER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Вернуть погашенный подарок в кошелёк' })
  @ApiOkResponse({
    description: 'restored: true — вернули сейчас; false — повтор или погашен другим чеком',
  })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED — код или receiptId не прошли проверку',
  })
  @ApiForbiddenResponse({ description: 'Кассиру возврат подарка без чека не положен' })
  @ApiNotFoundResponse({ description: 'GRANT_NOT_FOUND — такого кода в заведении нет' })
  async unredeemGrant(
    @Param('code') rawCode: string,
    @Body() body: unknown,
  ): Promise<UnredeemGrantResult> {
    // Та же проверка кода, что у погашения (4–32 знака): погашенное кассой обязано и возвращаться.
    const code = RedeemGrantInput.shape.code.safeParse(rawCode)
    const parsed = UnredeemGrantInput.safeParse(body)

    if (!code.success || !parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
      })
    }

    return this.posGrants.unredeem(code.data, parsed.data.receiptId)
  }

  private grantCode(raw: string): string {
    const parsed = PosGrantCode.safeParse(raw)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный код' },
      })
    }

    return parsed.data
  }

  @Post('grants/redeem')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Погасить промокод',
    description:
      'Гасит код гостя. Повтор с тем же receiptId возвращает первый ответ, ' +
      'а не отказ «код уже погашен»: иначе касса, потерявшая связь, не отдала бы подарок.',
  })
  @ApiOkResponse({ description: 'Код погашен — что отдать гостю' })
  async redeemGrant(@Body() body: unknown): Promise<RedeemGrantResult> {
    const parsed = RedeemGrantInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.redeemGrant(parsed.data)
  }

  @Post('transactions/:transactionId/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Отменить проведённый чек',
    description:
      'Компенсирует записи чека. Кассиру доступно 15 минут; менеджеру и владельцу — ' +
      'без окна, но только с комментарием. Кассир отменяет только свой чек. ' +
      'Повтор отмены возвращает прежний результат.',
  })
  @ApiForbiddenResponse({
    description:
      'VOID_WINDOW_EXPIRED — окно кассира истекло; VOID_NOT_OWN_RECEIPT — чек проводил другой сотрудник',
  })
  async voidTransaction(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown,
  ): Promise<PosVoidResult> {
    const parsed = PosVoidInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.voidTransaction(transactionId, parsed.data.reason, parsed.data.comment)
  }

  @Post('transactions/:transactionId/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Частичный возврат проведённого чека',
    description:
      'Возвращает гостю долю оплаты баллами и снимает долю начисленного за возвращённые ' +
      'деньги. Суммы — накопленные по чеку: повтор и опоздавший возврат ничего не задваивают.',
  })
  @ApiOkResponse({ description: 'Возврат учтён (или уже был учтён раньше)' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED, NOT_A_RECEIPT' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND — операции нет у этого заведения' })
  @ApiConflictResponse({ description: 'ALREADY_VOIDED — чек уже отменён целиком' })
  async refundTransaction(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown,
  ): Promise<PosRefundResult> {
    const parsed = PosRefundInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posService.refundTransaction(transactionId, parsed.data)
  }

  /** Только сервер кассы: состав — его данные, кассир с PIN их не присылает. */
  @Put('transactions/:transactionId/dishes')
  @Roles('POS_LINK')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Блюда проведённого чека',
    description:
      'Снимок состава целиком, только для показа владельцу: баллы и суммы не меняются. ' +
      'Повтор заменяет прежний снимок; после частичного возврата касса присылает остаток.',
  })
  @ApiOkResponse({ description: 'Состав сохранён' })
  @ApiBadRequestResponse({ description: 'VALIDATION_FAILED, NOT_A_RECEIPT' })
  @ApiForbiddenResponse({ description: 'Не связка кассы' })
  @ApiNotFoundResponse({ description: 'NOT_FOUND — операции нет у этого заведения' })
  async putDishes(
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() body: unknown,
  ): Promise<PutReceiptDishesResult> {
    const parsed = PutReceiptDishesInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posDishes.put(transactionId, parsed.data)
  }

  @Get('invite')
  @ApiOperation({
    summary: 'Что показать гостю, чтобы записать его у стойки',
    description:
      'QR и код личного источника сотрудника («Касса · Анна», у владельца «Приложение · Дан»). ' +
      'Источник заводится при первом открытии. Владелец его выключил — поля пустые.',
  })
  @ApiOkResponse({ description: 'Код, ссылка и название источника' })
  @ApiForbiddenResponse({ description: 'Приглашение с кассы выключено владельцем' })
  async invite(): Promise<PosInvite> {
    return this.posApp.invite()
  }

  @Get('history')
  @ApiOperation({
    summary: 'Свои чеки за период',
    description:
      'Только свои: чужая смена кассиру не показывается. Период — сегодня, неделя, месяц ' +
      'или произвольный диапазон, по часам заведения. Итог суммой приезжает вместе со списком.',
  })
  @ApiOkResponse({ description: 'Список операций и итог' })
  @ApiForbiddenResponse({ description: 'История смены выключена владельцем' })
  async history(@Query() query: Record<string, unknown>): Promise<PosHistory> {
    const parsed = PosHistoryQuery.safeParse(query)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Неверный период',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.posApp.history(parsed.data)
  }

  @Get('me')
  @ApiOperation({
    summary: 'Кто я и где работаю',
    description:
      'Имя, роль и заведение. Показатели смены и средняя оценка — только если владелец ' +
      'открыл их в настройках; иначе stats приходит пустым.',
  })
  @ApiOkResponse({ description: 'Профиль сотрудника на кассе' })
  async me(): Promise<PosMe> {
    return this.posApp.me()
  }
}
