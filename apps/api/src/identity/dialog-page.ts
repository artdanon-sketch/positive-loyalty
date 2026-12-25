import type { Prisma } from '../generated/prisma/client'

const SELECT = {
  id: true,
  author: true,
  staffId: true,
  text: true,
  delivery: true,
  channels: true,
  failure: true,
  createdAt: true,
  guestMessage: { select: { kind: true } },
} as const

export type DialogMessageRow = Prisma.GuestDialogMessageGetPayload<{ select: typeof SELECT }>

/** Страница истории: последние сообщения (или старше `before`), старые сверху. */
export const dialogPage = async (
  tx: Prisma.TransactionClient,
  dialogId: string,
  size: number,
  before: string | undefined,
): Promise<{ rows: DialogMessageRow[]; hasMore: boolean }> => {
  const cursor =
    before === undefined
      ? null
      : await tx.guestDialogMessage.findFirst({
          where: { id: before, dialogId },
          select: { createdAt: true },
        })

  const rows = await tx.guestDialogMessage.findMany({
    where: { dialogId, ...(cursor === null ? {} : { createdAt: { lt: cursor.createdAt } }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: size + 1,
    select: SELECT,
  })

  return { rows: rows.slice(0, size).reverse(), hasMore: rows.length > size }
}
