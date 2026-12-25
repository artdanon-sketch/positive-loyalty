import { ConflictException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common'
import { DIALOG_TEAM_UNANSWERED_MAX } from '@positive/contracts'

import type { SendRefusal } from '../identity/dialog.service'

/** Почему сообщение гостю не принято — кодом и словами для команды. */
export const dialogRefused = (refusal: SendRefusal): HttpException => {
  switch (refusal) {
    case 'NOT_FOUND':
      return new NotFoundException({ error: { code: 'NOT_FOUND', message: 'Гость не найден' } })
    case 'STOPPED':
      return new ConflictException({
        error: {
          code: 'DIALOG_STOPPED',
          message: 'Гость остановил переписку. Написать можно, только когда он напишет сам',
        },
      })
    case 'LEFT':
      return new ConflictException({
        error: { code: 'DIALOG_GUEST_LEFT', message: 'Гость больше не участвует в программе' },
      })
    case 'NO_APP':
      return new ConflictException({
        error: {
          code: 'DIALOG_NO_APP',
          message: 'Гость ни разу не входил в приложение: показать ему сообщение негде',
        },
      })
    case 'KEY_REUSED':
      return new ConflictException({
        error: {
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Этим ключом уже отправлено другое сообщение',
        },
      })
    case 'UNANSWERED_LIMIT':
      return new HttpException(
        {
          error: {
            code: 'DIALOG_UNANSWERED_LIMIT',
            message: `Гость не ответил на ${String(DIALOG_TEAM_UNANSWERED_MAX)} сообщений подряд. Подождите ответа или сутки`,
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
  }
}
