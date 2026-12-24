import type { Prisma } from '../generated/prisma/client'

/**
 * Единые баллы сети заведений. Миграция 20261223200000_points_network, бриф
 * D:/claude-work/network-points/БРИФ.md.
 *
 * Журнал остаётся по заведениям, кэш участия равен журналу участия. Баланс гостя В СЕТИ —
 * сумма его участий во всех заведениях сети; у одного участия он бывает отрицательным
 * (копил в Kefir, тратил в ThaiNuki). Заведение не в сети — баланс его участия, как раньше.
 *
 * Все функции ждут клиента ВНУТРИ `forTenant`: сеть берётся из объявленного заведения
 * (`app.tenant_id`), а не из аргумента — чужую сеть так не спросить.
 *
 * ГОНКА ДВУХ КАСС. Списание в Kefir и списание в ThaiNuki одновременно читают оба участия,
 * а пишут каждое своё. В Serializable (LedgerService.runSerializable) Postgres видит такую
 * пару как конфликт чтения-записи и одну из транзакций отклоняет — она повторяется уже с
 * новым балансом. Поэтому проверка «хватает ли баллов» сети — внутри транзакции списания.
 */

type RawClient = Pick<Prisma.TransactionClient, '$queryRaw'>

export interface NetworkMember {
  readonly tenantId: string
  readonly brandName: string
  readonly membershipId: string
  readonly pointsBalance: number
  readonly visitsTotal: number
  readonly lastVisitAt: Date | null
}

/** Участия гостя во всех заведениях сети объявленного; пусто — заведение не в сети. */
export const networkMembers = async (tx: RawClient, guestId: string): Promise<NetworkMember[]> =>
  tx.$queryRaw<NetworkMember[]>`SELECT * FROM points_network_members(${guestId})`

/**
 * Баланс, который видят гость и кассир: по сети, если заведение в сети, иначе `local`.
 */
export const pointsOf = async (tx: RawClient, guestId: string, local: number): Promise<number> => {
  const members = await networkMembers(tx, guestId)

  return members.length === 0
    ? local
    : members.reduce((sum, member) => sum + member.pointsBalance, 0)
}

/** Баланс участия по его id — для мест, где под рукой только участие. */
export const membershipPoints = async (
  tx: RawClient & Pick<Prisma.TransactionClient, 'membership'>,
  tenantId: string,
  membershipId: string,
): Promise<number> => {
  const membership = await tx.membership.findFirst({
    where: { id: membershipId, tenantId },
    select: { guestId: true, pointsBalance: true },
  })

  return membership === null ? 0 : pointsOf(tx, membership.guestId, membership.pointsBalance)
}

/** Балансы по сети для списка гостей; гостя нет в ответе — берётся его участие. */
export const networkTotals = async (
  tx: RawClient,
  guestIds: readonly string[],
): Promise<Map<string, number>> => {
  if (guestIds.length === 0) {
    return new Map()
  }

  const rows = await tx.$queryRaw<Array<{ guestId: string; points: bigint }>>`
    SELECT * FROM points_network_totals(${[...guestIds]}::text[])
  `

  return new Map(rows.map((row) => [row.guestId, Number(row.points)]))
}

/** Гость уже покупал или получил подарок новичка в соседнем заведении сети. */
export const welcomeTakenInNetwork = async (tx: RawClient, guestId: string): Promise<boolean> => {
  const [row] = await tx.$queryRaw<Array<{ taken: boolean }>>`
    SELECT points_network_welcome_taken(${guestId}) AS taken
  `

  return row?.taken === true
}

/**
 * Общие правила сети — из этого заведения во все соседние. Зовётся в транзакции, которая
 * сохранила настройки: правила сети не расходятся ни на один чек.
 */
export const syncNetworkRules = async (tx: RawClient): Promise<void> => {
  await tx.$queryRaw`SELECT points_network_sync_rules()`
}

/**
 * Балансы гостевого контура: гость видит все свои участия сам (RLS гостя), поэтому сумма
 * по сети считается здесь, без функции базы. Участие заведения в сети показывает баланс
 * всей сети, отдельного заведения — своё.
 */
export const guestNetworkPoints = (
  rows: ReadonlyArray<{
    readonly tenantId: string
    readonly pointsBalance: number
    readonly pointsNetworkId: string | null
  }>,
): Map<string, number> => {
  const byNetwork = new Map<string, number>()
  for (const row of rows) {
    if (row.pointsNetworkId !== null) {
      byNetwork.set(
        row.pointsNetworkId,
        (byNetwork.get(row.pointsNetworkId) ?? 0) + row.pointsBalance,
      )
    }
  }

  return new Map(
    rows.map((row) => [
      row.tenantId,
      row.pointsNetworkId === null
        ? row.pointsBalance
        : (byNetwork.get(row.pointsNetworkId) ?? row.pointsBalance),
    ]),
  )
}

/**
 * Куда уходит баланс при выключении сети: заведение последнего визита. Визитов не было
 * нигде — где больше баллов; поровну — первое по названию (порядок функции в базе).
 */
export const pickSplitTarget = (members: readonly NetworkMember[]): NetworkMember | null => {
  let best: NetworkMember | null = null

  for (const member of members) {
    if (best === null) {
      best = member
      continue
    }
    const a = member.lastVisitAt?.getTime() ?? -Infinity
    const b = best.lastVisitAt?.getTime() ?? -Infinity
    if (a > b || (a === b && member.pointsBalance > best.pointsBalance)) {
      best = member
    }
  }

  return best
}

export interface GuestSplit {
  readonly guestId: string
  readonly target: NetworkMember
  /** Участия, баланс которых уходит в целевое; пусто — переносить нечего. */
  readonly moves: ReadonlyArray<{ readonly from: NetworkMember }>
  /** Сколько придёт в целевое (со знаком). */
  readonly incoming: number
}

/** План выключения сети: что куда уйдёт. Один запрос — для предпросмотра и для записи. */
export const planNetworkSplit = async (tx: RawClient): Promise<GuestSplit[]> => {
  const rows = await tx.$queryRaw<Array<NetworkMember & { guestId: string }>>`
    SELECT * FROM points_network_shared_members()
  `
  const byGuest = new Map<string, NetworkMember[]>()
  for (const { guestId, ...member } of rows) {
    const list = byGuest.get(guestId) ?? []
    list.push(member)
    byGuest.set(guestId, list)
  }

  const plan: GuestSplit[] = []
  for (const [guestId, members] of byGuest) {
    const target = pickSplitTarget(members)
    if (target === null) {
      continue
    }
    const moves = members
      .filter((member) => member.membershipId !== target.membershipId && member.pointsBalance !== 0)
      .map((from) => ({ from }))
    plan.push({
      guestId,
      target,
      moves,
      incoming: moves.reduce((sum, move) => sum + move.from.pointsBalance, 0),
    })
  }

  return plan
}
