import { createHash } from 'node:crypto'

/**
 * SHA-256 hex случайного секрета, который предъявляют вместо подписи: билета,
 * ключа сайта. Медленный хеш (как у PIN) таким секретам не нужен — 256 бит не
 * подбирают, а искать по равенству хеша можно одним индексом.
 */
export const hashSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex')
