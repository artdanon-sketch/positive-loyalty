import { getEnv } from '../common/config/env'
import type { PrismaService } from './prisma.service'
import type { Prisma } from '../generated/prisma/client'

/**
 * Живая связка с кассой POSitive — одно условие на всех: бэк-офис (флаг «касса
 * подключена»), кошелёк гостя (где показать код) и доставка событий кассе.
 * Отозванная связка — не связка, даже если флаг `isActive` не сняли.
 */
export const LIVE_POS_LINK = { isActive: true, revokedAt: null } as const

export const isPosLinked = async (
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<boolean> =>
  (await tx.posLink.findFirst({ where: { tenantId, ...LIVE_POS_LINK }, select: { id: true } })) !==
  null

/**
 * Промокод, который касса POSitive выдала сама и сама гасит: его зеркало в
 * лояльности заводится с ключом `posgrant:<заведение>:<код>` в `nonce` (ветка
 * feat/pos-promo-grants, `pos-grants.service.ts`). Ему «касса не гасит» не пишем.
 */
export const POS_GRANT_NONCE_PREFIX = 'posgrant:'

/**
 * Погасит ли код касса заведения: да, если кассы POSitive нет (гасит своя касса
 * лояльности), код выдала сама касса POSitive или касса POSitive уже гасит
 * подарки кошелька (`POS_TILL_REDEEMS_CODES=1`, с 15.12.2026). `nonce` — null у
 * кода, которого ещё нет (промо-сертификат до «Забрать»). Единственное место этого правила.
 */
export const tillRedeemsCode = (
  posLinked: ReadonlySet<string>,
  tenantId: string,
  nonce: string | null,
  posRedeemsAll: boolean = getEnv().posTillRedeemsCodes,
): boolean =>
  posRedeemsAll || !posLinked.has(tenantId) || (nonce?.startsWith(POS_GRANT_NONCE_PREFIX) ?? false)

/**
 * Какие из заведений ведут чеки кассой POSitive. Связка лежит под политикой
 * заведения, поэтому читается в его контуре — по очереди, а не пачкой
 * транзакций: кошелёк опрашивается раз в 30 секунд, и параллельные транзакции
 * при маленьком пуле упирались бы в `maxWait` (ревью круга 2, Ж9). Заведений у
 * гостя с живыми кодами — обычно одно-два.
 */
export const posLinkedTenants = async (
  prisma: PrismaService,
  tenantIds: readonly string[],
): Promise<Set<string>> => {
  const linked = new Set<string>()

  for (const tenantId of new Set(tenantIds)) {
    if (await prisma.forTenant(tenantId, async (tx) => isPosLinked(tx, tenantId))) {
      linked.add(tenantId)
    }
  }

  return linked
}
