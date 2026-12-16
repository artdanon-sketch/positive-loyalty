import { Body, Controller, HttpCode, Ip, Logger, Post } from '@nestjs/common'
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { ClientErrorInput } from '@positive/contracts'
import { createZodDto } from 'nestjs-zod'

import { Public } from '../common/tenant/public.decorator'

class ClientErrorDto extends createZodDto(ClientErrorInput) {}

/** Больше не пишем: сломанная сборка на тысяче телефонов не должна топить журнал. */
const PER_MINUTE = 60
/** С одного адреса: один шутник не займёт всё и не спрячет настоящие ошибки. */
const PER_ADDRESS = 10
const MINUTE_MS = 60_000

/**
 * Что сломалось на телефоне гостя: строка в журнал сервера. docs/02, раздел 2.17.
 *
 * Без входа: ломается и сам вход. Ничего не хранит и не отвечает — поэтому и незачем
 * подделывать; всё, что можно сделать, — занять свою долю строк в минуту.
 */
@ApiTags('client-errors')
@Controller('client-errors')
@Public()
export class ClientErrorsController {
  private readonly logger = new Logger('ClientError')
  private windowStart = 0
  private written = 0
  private dropped = 0
  private readonly byAddress = new Map<string, number>()

  @Post()
  @HttpCode(204)
  @ApiOperation({ summary: 'Ошибка приложения — в журнал сервера' })
  @ApiNoContentResponse({ description: 'Принято (или отброшено: больше 10 в минуту с адреса)' })
  report(@Body() body: ClientErrorDto, @Ip() address: string): void {
    this.write(body, address)
  }

  write(input: ClientErrorInput, address: string, now = Date.now()): boolean {
    if (now - this.windowStart >= MINUTE_MS) {
      if (this.dropped > 0) {
        this.logger.warn(`Отброшено за минуту: ${String(this.dropped)}`)
      }
      this.windowStart = now
      this.written = 0
      this.dropped = 0
      this.byAddress.clear()
    }

    const own = this.byAddress.get(address) ?? 0
    if (own >= PER_ADDRESS || this.written >= PER_MINUTE) {
      this.dropped += 1
      return false
    }
    this.byAddress.set(address, own + 1)
    this.written += 1
    // JSON одной строкой: перевод строки в тексте не подделает чужую запись журнала.
    this.logger.warn(JSON.stringify(input))

    return true
  }
}
