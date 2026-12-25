import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { isReceiptRef } from '@positive/contracts'
import type { PutReceiptDishesInput, PutReceiptDishesResult } from '@positive/contracts'

import { TenantContext } from '../common/tenant/tenant-context'
import { PrismaService } from '../core/prisma.service'

/** Карты склеивают по цепочке: столько звеньев, как у уведомлений о баллах. */
const MERGE_HOPS = 5

/**
 * Состав чека от сервера кассы. docs/02, раздел 3.5б.
 *
 * ТОЛЬКО ПОКАЗ: журнал, баланс и визиты здесь не трогаются. Чек находится по записи
 * журнала, а гость — по её участию: назвать другого гостя или чужое заведение нечем.
 */
@Injectable()
export class PosDishesService {
  constructor(private readonly prisma: PrismaService) {}

  async put(transactionId: string, input: PutReceiptDishesInput): Promise<PutReceiptDishesResult> {
    const { tenantId } = TenantContext.getOrThrow()

    await this.prisma.forTenant(tenantId, async (tx) => {
      const entry = await tx.ledgerEntry.findFirst({
        where: { id: transactionId, tenantId },
        select: { refType: true, refId: true, membershipId: true },
      })
      if (entry === null) {
        throw new NotFoundException({
          error: { code: 'NOT_FOUND', message: 'Операция не найдена' },
        })
      }
      if (!isReceiptRef(entry.refType) || entry.refId === null) {
        throw new BadRequestException({
          error: { code: 'NOT_A_RECEIPT', message: 'Блюда бывают только у чека' },
        })
      }

      const guestId = await this.guestOf(tx, tenantId, entry.membershipId)
      const receipt = { tenantId, receiptId: entry.refId }
      const { membershipId } = entry
      const dishes = { guestId, membershipId, siteOrderNo: input.siteOrderNo, items: input.items }
      await tx.receiptDishes.upsert({
        where: { tenantId_receiptId: receipt },
        create: { ...receipt, ...dishes },
        update: dishes,
      })
    })

    return { transactionId, saved: input.items.length }
  }

  /** Карты могли склеить, пока состав ехал: он ложится на ту, с которой гость ходит. */
  private async guestOf(
    tx: Parameters<Parameters<PrismaService['forTenant']>[1]>[0],
    tenantId: string,
    membershipId: string,
  ): Promise<string> {
    const read = (id: string) =>
      tx.membership.findFirstOrThrow({
        where: { tenantId, id },
        select: { guestId: true, mergedIntoId: true },
      })

    let member = await read(membershipId)
    for (let hop = 0; member.mergedIntoId !== null && hop < MERGE_HOPS; hop += 1) {
      member = await read(member.mergedIntoId)
    }
    return member.guestId
  }
}
