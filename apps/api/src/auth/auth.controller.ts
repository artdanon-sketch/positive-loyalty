import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Ip,
  Headers,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import {
  RefreshInput,
  StaffEmailLoginInput,
  StaffPinLoginInput,
  StaffPosLinkInput,
  StaffPosTicketLoginInput,
} from '@positive/contracts'
import type { AuthTokens } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'

import { AuthService, type RequestMeta } from './auth.service'

/**
 * Аутентификация. Оба маршрута публичны по определению: токена ещё нет.
 *
 * `@Public()` здесь не послабление, а единственный корректный вариант —
 * и он виден в диффе одной строкой, что и было целью глобального гварда.
 */
@ApiTags('auth')
@Controller('auth')
@Public()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('staff/pin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Вход сотрудника по PIN',
    description:
      'Заведение определяется по зарегистрированному устройству, а не по телу запроса. ' +
      'Любой отказ отдаёт одинаковый 401 без подробностей.',
  })
  @ApiUnauthorizedResponse({ description: 'Устройство, сотрудник или PIN не подошли' })
  async staffPin(@Body() body: unknown): Promise<AuthTokens> {
    const parsed = StaffPinLoginInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Некорректный запрос',
          // Только имена полей: значения содержат PIN.
          details: { fields: parsed.error.issues.map((issue) => issue.path.join('.')) },
        },
      })
    }

    return this.authService.staffPinLogin(parsed.data.deviceId, parsed.data.pin)
  }

  @Post('staff/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Вход владельца и менеджера по почте и паролю',
    description:
      'Заведение определяется по почте, а не по телу запроса. ' +
      'Любой отказ отдаёт одинаковый 401 без подробностей.',
  })
  @ApiUnauthorizedResponse({ description: 'Почта или пароль не подошли' })
  async staffEmail(@Body() body: unknown): Promise<AuthTokens> {
    const parsed = StaffEmailLoginInput.safeParse(body)

    if (!parsed.success) {
      throw withPasswordInvalid(parsed.error.issues)
    }

    return this.authService.staffEmailLogin(parsed.data.email, parsed.data.password)
  }

  @Post('staff/pos-ticket')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Вход владельца и менеджера из POSik — по одноразовому билету, без пароля',
    description:
      'Билет выписывает сервер POSitive, живёт минуту, гасится первым обменом. Заведение — ' +
      'по связке кассы из билета, человек — по почте внутри этого заведения.',
  })
  @ApiUnauthorizedResponse({
    description: 'Билет подделан, просрочен, уже использован или вход выключен',
  })
  @ApiForbiddenResponse({
    description: 'Билет настоящий, но сотрудника с этой почтой в заведении нет',
  })
  @ApiBadRequestResponse({ description: 'Тело не по схеме: нет билета или лишние поля' })
  async staffPosTicket(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<AuthTokens> {
    const parsed = StaffPosTicketLoginInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
      })
    }

    return this.authService.staffPosTicketLogin(
      parsed.data.ticket,
      parsed.data.others,
      requestMeta(ip, userAgent),
    )
  }

  @Post('staff/pos-link')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Связать человека POSitive с сотрудником заведения — один раз, паролем',
    description:
      'Пропуск — из отказа POS_TICKET_LINK_REQUIRED входа по билету. Дальше вход из POSik без пароля.',
  })
  @ApiUnauthorizedResponse({
    description: 'Пропуск просрочен или подделан, почта или пароль не подошли',
  })
  @ApiForbiddenResponse({ description: 'Почта — сотрудник другого заведения лояльности' })
  @ApiBadRequestResponse({ description: 'Тело не по схеме' })
  async staffPosLink(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<AuthTokens> {
    const parsed = StaffPosLinkInput.safeParse(body)

    if (!parsed.success) {
      throw withPasswordInvalid(parsed.error.issues)
    }

    return this.authService.staffPosLink(
      parsed.data.linkToken,
      parsed.data.email,
      parsed.data.password,
      requestMeta(ip, userAgent),
    )
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Обновление сессии',
    description:
      'Refresh ротируется: старый инвалидируется. Повторное использование отозванного ' +
      'гасит всю цепочку сессий — это признак кражи, а не ошибки клиента.',
  })
  @ApiUnauthorizedResponse({ description: 'Refresh недействителен, просрочен или уже использован' })
  async refresh(@Body() body: unknown): Promise<AuthTokens> {
    const parsed = RefreshInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
      })
    }

    return this.authService.refresh(parsed.data.refreshToken)
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Выйти: закрыть этот вход на сервере',
    description: 'Гаснет вся цепочка сессии. Негодный или чужой токен — тот же 204.',
  })
  async logout(@Body() body: unknown): Promise<void> {
    const parsed = RefreshInput.safeParse(body)

    if (!parsed.success) {
      throw new BadRequestException({
        error: { code: 'VALIDATION_FAILED', message: 'Некорректный запрос' },
      })
    }

    await this.authService.logout(parsed.data.refreshToken)
  }
}

/**
 * Отказ валидации для тел с паролем: сообщение первой проблемы — наружу,
 * в детали — только имена полей, значения содержат пароль.
 */
const withPasswordInvalid = (
  issues: readonly { path: PropertyKey[]; message: string }[],
): BadRequestException =>
  new BadRequestException({
    error: {
      code: 'VALIDATION_FAILED',
      message: issues[0]?.message ?? 'Некорректный запрос',
      details: { fields: issues.map((issue) => issue.path.join('.')) },
    },
  })

/** IP и браузер — в аудит входа из POSik; строку браузера режем, она бывает огромной. */
export const requestMeta = (ip: string, userAgent: string | undefined): RequestMeta => ({
  ip,
  userAgent: userAgent?.slice(0, 300) ?? null,
})
