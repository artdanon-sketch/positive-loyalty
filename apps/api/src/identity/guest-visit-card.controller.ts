import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common'
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger'
import type { GuestVisitCardResult } from '@positive/contracts'

import { Public } from '../common/tenant/public.decorator'
import { PrismaService } from '../core/prisma.service'
import { VisitCardService } from '../core/visit-card.service'

import { currentGuestId } from './current-guest'
import { GuestGuard } from './guest.guard'

/** Карточка посещений в приложении гостя. docs/02, раздел 3.13. */
@ApiTags('guest')
@Controller('guest/venues/:tenantId/visit-card')
@Public()
@UseGuards(GuestGuard)
export class GuestVisitCardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitCardService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Отметки гостя, сколько осталось и что подарят' })
  @ApiOkResponse({ description: 'card: null — заведение карточкой не пользуется' })
  @ApiUnauthorizedResponse({ description: 'Гость не вошёл' })
  @ApiNotFoundResponse({ description: 'Гость не участник этого заведения' })
  async card(@Param('tenantId', ParseUUIDPipe) tenantId: string): Promise<GuestVisitCardResult> {
    const guestId = currentGuestId()
    // Участие — контуром гостя: чужую карточку он не попросит даже по чужому номеру заведения.
    const member = await this.prisma.forGuest(guestId, (tx) =>
      tx.membership.findFirst({ where: { guestId, tenantId }, select: { id: true } }),
    )
    if (member === null) {
      throw new NotFoundException({
        error: { code: 'NOT_FOUND', message: 'Вы ещё не гость этого заведения' },
      })
    }

    return { card: await this.visits.forGuest(tenantId, member.id) }
  }
}
