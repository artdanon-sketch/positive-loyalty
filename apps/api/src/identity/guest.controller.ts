import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import { GuestBirthdayInput, GuestPointsIntent, UpdateGuestProfileInput } from '@positive/contracts'
import type {
  GuestCardCodeResult,
  GuestLogins,
  GuestMe,
  GuestQrToken,
  GuestSavings,
  GuestWallet,
} from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { GuestGuard } from './guest.guard'
import { GuestService } from './guest.service'

/**
 * API гостя. docs/02, разделы 2.1–2.2 и 2.7.
 *
 * @Public снимает тенантный гвард — у гостя нет заведения;
 * GuestGuard ставит своё требование: гостевой токен в запросе.
 */
@ApiTags('guest')
@Controller('guest')
@Public()
@UseGuards(GuestGuard)
export class GuestController {
  constructor(private readonly guestService: GuestService) {}

  @Get('me')
  @ApiOperation({ summary: 'Профиль гостя' })
  async me(): Promise<GuestMe> {
    return this.guestService.me()
  }

  @Put('me')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Изменить имя и язык',
    description:
      'Телефон меняется входом по новому номеру, день рождения ставится один раз, ' +
      '«турист или резидент» — наблюдение системы, а не анкета.',
  })
  @ApiOkResponse({ description: 'Обновлённый профиль' })
  @ApiBadRequestResponse({ description: 'Имя короче двух знаков или неизвестный язык' })
  async updateProfile(@Body() body: unknown): Promise<GuestMe> {
    const parsed = UpdateGuestProfileInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректный запрос',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.guestService.updateProfile(parsed.data)
  }

  @Put('me/birthday')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Указать день рождения — один раз',
    description:
      'Заведения дарят подарок ко дню рождения. Дата указывается один раз: иначе подарок ' +
      'можно было бы получать, меняя дату.',
  })
  @ApiOkResponse({ description: 'Профиль с днём рождения' })
  @ApiBadRequestResponse({ description: 'Дата не YYYY-MM-DD, из будущего или раньше 1900 года' })
  @ApiConflictResponse({ description: 'BIRTHDAY_ALREADY_SET — день рождения уже указан' })
  async setBirthday(@Body() body: unknown): Promise<GuestMe> {
    const parsed = GuestBirthdayInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: parsed.error.issues[0]?.message ?? 'Некорректная дата',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.guestService.setBirthday(parsed.data.date)
  }

  @Put('me/points-intent')
  @HttpCode(200)
  @ApiOperation({
    summary: '«Коплю / Трачу» — что сделать с баллами на кассе',
    description:
      'Баллы не двигает: только подсказка кассиру, списание он проводит сам. ' +
      'Выбор один на все заведения и держится, пока гость его не сменит.',
  })
  @ApiOkResponse({ description: 'Сохранённый выбор' })
  @ApiBadRequestResponse({ description: 'Не SAVE и не SPEND' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  async setPointsIntent(@Body() body: unknown): Promise<GuestPointsIntent> {
    const parsed = GuestPointsIntent.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Выберите: копить или тратить баллы',
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.guestService.setPointsIntent(parsed.data)
  }

  @Get('wallet')
  @ApiOperation({
    summary: 'Кошелёк: баллы во всех заведениях',
    description:
      'detail=1 добавляет адрес «Заказать» заведения (orderUrl) и пометку подарка соседа ' +
      '(partner). detail=2 сверх того — обещанные приветственные (welcomePending): сборки ' +
      'с detail=1 его не знают. Без detail — прежний ответ: строгая схема старых сборок. ' +
      'partner=1 — отметка блогера у участия (partner): сборки до 173 её не знают. ' +
      'offers=1 — карточка спецпредложения у подарка (special): прежние сборки её не знают. ' +
      'shared=1 — у каких заведений баллы общие (sharedPoints): прежние сборки поля не знают. ' +
      'intent=1 — выбор «Коплю / Трачу» (pointsIntent): прежние сборки поля не знают. ' +
      'visits=1 — карточка посещений у участия (visits): прежние сборки поля не знают.',
  })
  async wallet(
    @Query('detail') detail?: string,
    @Query('partner') partner?: string,
    @Query('offers') offers?: string,
    @Query('shared') shared?: string,
    @Query('intent') intent?: string,
    @Query('visits') visits?: string,
  ): Promise<GuestWallet> {
    return this.guestService.wallet(
      detail === '2' ? 2 : detail === '1' ? 1 : 0,
      partner === '1',
      offers === '1',
      shared === '1',
      intent === '1',
      visits === '1',
    )
  }

  @Get('logins')
  @ApiOperation({
    summary: 'Чем гость может войти',
    description: 'Телефон и привязанные аккаунты (Google, Telegram, LINE) — без номеров и почт.',
  })
  @ApiOkResponse({ description: 'Способы входа: PHONE, GOOGLE, TELEGRAM, LINE' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  async logins(): Promise<GuestLogins> {
    return this.guestService.logins()
  }

  @Get('savings')
  @ApiOperation({
    summary: 'Сколько гость сэкономил баллами за всё время',
    description:
      'Сумма оплат баллами во всех заведениях минус отменённые оплаты, в минорных единицах. ' +
      'Скидка заведений в режиме DISCOUNT не входит: в журнале баллов её нет.',
  })
  @ApiOkResponse({ description: 'Сумма в минорных единицах' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  async savings(): Promise<GuestSavings> {
    return this.guestService.savings()
  }

  @Get('qr-token')
  @ApiOperation({
    summary: 'Токен для показа на кассе',
    description:
      'Короткоживущий и отдельного вида: перехваченный с экрана код не годится ' +
      'ни для входа, ни для гостевого API.',
  })
  qrToken(): GuestQrToken {
    return this.guestService.qrToken()
  }

  @Get('card-code')
  @ApiOperation({
    summary: 'Код карты — шесть цифр под QR',
    description:
      'Для кассы без 2D-сканера: кассир набирает код, и касса находит гостя так же, ' +
      'как по QR (GET /v1/pos/guest?code=…). Пока карта открыта — тот же код, но не дольше ' +
      'десяти минут с выдачи; первая удачная находка на кассе его гасит.',
  })
  @ApiOkResponse({ description: 'Шесть цифр и сколько секунд они живут' })
  @ApiUnauthorizedResponse({ description: 'Нет гостевого токена' })
  cardCode(): GuestCardCodeResult {
    return this.guestService.cardCode()
  }
}
