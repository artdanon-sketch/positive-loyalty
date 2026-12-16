import { createHash } from 'node:crypto'

/** Хеш одноразового приглашения блогеру: в базе — только он, ссылка — у POSitive. */
export const claimTokenHash = (token: string): string =>
  createHash('sha256').update(`partner-claim:${token}`).digest('hex')
