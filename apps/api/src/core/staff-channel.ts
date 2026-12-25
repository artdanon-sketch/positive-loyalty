import { HUMAN_CODE_LENGTH } from '@positive/contracts'

import type { Prisma, Role } from '../generated/prisma/client'
import { randomCode } from './random-code'

/**
 * Источник QR, который показывают из приложения: «Касса · Анна», «Приложение · Дан».
 * docs/02, разделы 3.9 и 5.9.
 *
 * ОДИН НА ЧЕЛОВЕКА, ПО `staffId`, А НЕ ПО НАЗВАНИЮ: переименование и второй телефон
 * нового источника не заводят. Уволенный QR показать не может — сессии нет, а его
 * прошлые гости остаются в отчёте под его именем.
 *
 * ЧУЖОЙ ИСТОЧНИК НЕ ПОДСТАВЛЯЕТСЯ НИКОГДА. Раньше брался самый старый включённый, и
 * гости, приглашённые с телефона, числились пришедшими с «Таблички на столе».
 *
 * РЕШЕНИЕ ВЛАДЕЛЬЦА НЕ ОБХОДИТСЯ: выключил источник человека — его QR нет; выключил
 * все свои источники — новый сам собой не появится.
 */

type Tx = Prisma.TransactionClient

export interface InviteChannel {
  readonly code: string
  readonly name: string
}

interface ChannelStaff {
  readonly id: string
  readonly displayName: string
  readonly role: Role
}

/** Сессия без сотрудника: назвать некого, но это всё равно касса. */
const NO_STAFF_NAME = 'Стойка кассы'

const baseName = ({ role, displayName }: ChannelStaff): string =>
  `${role === 'OWNER' ? 'Приложение' : 'Касса'} · ${displayName}`

/** Название уже от этого имени: само или с номером тёзки («Касса · Анна 2»). */
const isNameOf = (name: string, base: string): boolean =>
  name === base || (name.startsWith(`${base} `) && /^\d+$/.test(name.slice(base.length + 1)))

/**
 * Две Анны в отчёте неразличимы — вторая получает номер. Свой источник не в счёт: иначе
 * «анна», исправленная на «Анна», стала бы «Анна 2».
 */
const freeName = async (tx: Tx, tenantId: string, staff: ChannelStaff): Promise<string> => {
  const base = baseName(staff)
  const taken = await tx.acquisitionChannel.findMany({
    where: { tenantId, name: { startsWith: base, mode: 'insensitive' } },
    select: { name: true, staffId: true },
  })
  const names = new Set(
    taken.filter(({ staffId }) => staffId !== staff.id).map(({ name }) => name.toLowerCase()),
  )
  let name = base

  for (let next = 2; names.has(name.toLowerCase()); next += 1) {
    name = `${base} ${String(next)}`
  }

  return name
}

/** Две кассы разом — один источник; два тёзки разом — разные названия. */
const lockChannels = async (tx: Tx, tenantId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`default-channel:${tenantId}`}))`
}

/** Владелец выключил все свои источники. Источники блогеров и сотрудников не в счёт. */
const allSwitchedOff = async (tx: Tx, tenantId: string): Promise<boolean> => {
  const own = await tx.acquisitionChannel.findMany({
    where: { tenantId, staffId: null, partner: { is: null } },
    select: { isActive: true },
  })

  return own.length > 0 && own.every(({ isActive }) => !isActive)
}

/** Имя или роль сменились — источник человека называется по-новому. Источника нет — ничего. */
export const renameStaffChannel = async (
  tx: Tx,
  tenantId: string,
  staff: ChannelStaff,
): Promise<void> => {
  const where = { tenantId_staffId: { tenantId, staffId: staff.id } }
  const current = await tx.acquisitionChannel.findUnique({ where, select: { name: true } })

  if (current === null || isNameOf(current.name, baseName(staff))) {
    return
  }

  await lockChannels(tx, tenantId)
  await tx.acquisitionChannel.update({
    where,
    data: { name: await freeName(tx, tenantId, staff) },
  })
}

/** Источник для QR из приложения. null — владелец его выключил, показывать нечего. */
export const inviteChannel = async (
  tx: Tx,
  tenantId: string,
  staffId: string | null,
): Promise<InviteChannel | null> => {
  const staff =
    staffId === null
      ? null
      : await tx.staff.findFirst({
          where: { id: staffId, tenantId },
          select: { id: true, displayName: true, role: true },
        })

  const find = async (): Promise<(InviteChannel & { isActive: boolean }) | null> =>
    tx.acquisitionChannel.findFirst({
      where:
        staff === null
          ? { tenantId, staffId: null, name: NO_STAFF_NAME, partner: { is: null } }
          : { tenantId, staffId: staff.id },
      select: { code: true, name: true, isActive: true },
    })

  if (staff !== null) {
    await renameStaffChannel(tx, tenantId, staff)
  }

  let current = await find()

  if (current === null) {
    await lockChannels(tx, tenantId)
    current = await find()
  }

  if (current !== null) {
    return current.isActive ? { code: current.code, name: current.name } : null
  }

  if (await allSwitchedOff(tx, tenantId)) {
    return null
  }

  return tx.acquisitionChannel.create({
    data: {
      tenantId,
      staffId: staff?.id ?? null,
      name: staff === null ? NO_STAFF_NAME : await freeName(tx, tenantId, staff),
      code: randomCode(HUMAN_CODE_LENGTH),
    },
    select: { code: true, name: true },
  })
}
