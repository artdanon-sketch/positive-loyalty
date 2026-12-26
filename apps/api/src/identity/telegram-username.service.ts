import { Injectable, Logger } from '@nestjs/common'
import { normalizeTelegramUsername } from '@positive/contracts'

import { PrismaService } from '../core/prisma.service'

import { TelegramBotService } from './telegram-bot.service'

/**
 * Ник Telegram у способа входа. docs/02, раздел 3.12.
 *
 * Ник — ТОЛЬКО ПОДСКАЗКА ДЛЯ ПОИСКА: его меняют и отдают другому, поэтому находка всегда
 * сверяется с Telegram по числовому id (`PromoRecipientService`). Запоминаем его из того, что
 * прислал и подписал сам Telegram. Сбой записи не должен мешать ни входу, ни ответу бота.
 *
 * В журнал ник не пишем никогда.
 */
@Injectable()
export class TelegramUsernameService {
  private readonly logger = new Logger(TelegramUsernameService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotService,
  ) {}

  async remember(telegramId: string, raw: string | null): Promise<void> {
    const username = raw === null ? null : normalizeTelegramUsername(raw)

    try {
      // Таблица способов входа политикой не закрыта: гость здесь ещё не объявлен.
      const { count } = await this.prisma.guestIdentity.updateMany({
        where: {
          provider: 'TELEGRAM',
          externalId: telegramId,
          OR: [
            { usernameAt: null },
            username === null
              ? { username: { not: null } }
              : { OR: [{ username: null }, { username: { not: username } }] },
          ],
        },
        data: { username, usernameAt: new Date() },
      })

      // Ник у Telegram один на всех: появился у этого — у прежнего хозяина его больше нет.
      if (count > 0 && username !== null) {
        await this.prisma.guestIdentity.updateMany({
          where: { provider: 'TELEGRAM', username, externalId: { not: telegramId } },
          data: { username: null, usernameAt: new Date() },
        })
      }
    } catch (error) {
      this.logger.warn(`Ник не записан: ${error instanceof Error ? error.name : 'неизвестно'}`)
    }
  }

  /** Вход подтвердили кнопкой: аккаунт записан позже сообщения бота, поэтому спрашиваем ник сами. */
  async refresh(telegramId: string): Promise<void> {
    try {
      const person = await this.bot.api.getPerson(telegramId)
      if (person !== null) {
        await this.remember(telegramId, person.username)
      }
    } catch (error) {
      this.logger.warn(`Ник не спрошен: ${error instanceof Error ? error.message : 'неизвестно'}`)
    }
  }
}
