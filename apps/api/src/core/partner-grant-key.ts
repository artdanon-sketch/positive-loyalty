import { createHash } from 'node:crypto'

/**
 * Ключ идемпотентности: условие + гость + запись журнала.
 *
 * Именно тройка, а не пара. Без записи журнала гость получил бы подарок
 * один раз за всю жизнь партнёрства; без гостя — один раз на всех.
 */
export const partnerGrantKey = (termId: string, guestId: string, sourceEntryId: string): string =>
  createHash('sha256').update(`${termId}|${guestId}|${sourceEntryId}`).digest('hex')
