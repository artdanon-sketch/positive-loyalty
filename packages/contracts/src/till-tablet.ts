import { z } from 'zod'

/**
 * Планшет программы кассира. docs/02, раздел 1.4.4.
 *
 * Код устройства у кассира свой на каждого человека, и владелец, не знавший его,
 * не мог открыть программу вовсе (16.12.2026: «я не знаю логин и пароль»). Планшет —
 * вещь заведения: владелец подключает его один раз одноразовым кодом, а люди
 * выбирают своё имя и вводят PIN.
 */

/** Без похожих символов: 0/O, 1/I/L не спутать на слух и на глаз. */
export const TABLET_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const TABLET_CODE_LENGTH = 8

/** Код диктуют и печатают как попало: строчными, с пробелом или точкой посередине. */
export const TabletCode = z
  .string()
  .max(40)
  .transform((value) => value.toUpperCase().replace(/[^0-9A-Z]/g, ''))
  .refine(
    (value) =>
      value.length === TABLET_CODE_LENGTH &&
      [...value].every((char) => TABLET_CODE_ALPHABET.includes(char)),
    'Код планшета — восемь букв и цифр из «Команды»',
  )

/** Ключ планшета: 32 случайных байта в base64url. Хранится на планшете, у нас — только хеш. */
const TabletKey = z.string().min(40).max(64)

export const CreateTabletInput = z.object({ label: z.string().trim().min(1).max(60) }).strict()
export type CreateTabletInput = z.infer<typeof CreateTabletInput>

/** Код отдаётся один раз: в базе лежит его хеш. */
export const CreateTabletResult = z
  .object({ id: z.uuid(), code: z.string(), expiresAt: z.iso.datetime() })
  .strict()
export type CreateTabletResult = z.infer<typeof CreateTabletResult>

export const TillTablet = z
  .object({
    id: z.uuid(),
    label: z.string(),
    pairedAt: z.iso.datetime(),
    lastSeenAt: z.iso.datetime().nullable(),
  })
  .strict()
export type TillTablet = z.infer<typeof TillTablet>

export const PairTabletInput = z
  .object({
    code: TabletCode,
    /** Прежний ключ этого же планшета: подключили заново — старый гаснет. */
    replaces: TabletKey.optional(),
  })
  .strict()
export type PairTabletInput = z.infer<typeof PairTabletInput>

export const PairTabletResult = z.object({ tabletKey: z.string() }).strict()
export type PairTabletResult = z.infer<typeof PairTabletResult>

export const TabletRosterInput = z.object({ tabletKey: TabletKey }).strict()
export type TabletRosterInput = z.infer<typeof TabletRosterInput>

/** Что видно до входа: название заведения и имена тех, кто может войти PIN. */
export const TabletRoster = z
  .object({
    venue: z.string(),
    label: z.string(),
    staff: z.array(z.object({ id: z.uuid(), displayName: z.string() }).strict()),
  })
  .strict()
export type TabletRoster = z.infer<typeof TabletRoster>

export const TabletLoginInput = z
  .object({
    tabletKey: TabletKey,
    staffId: z.uuid(),
    pin: z.string().min(4).max(32).regex(/^\d+$/, 'PIN состоит только из цифр'),
  })
  .strict()
export type TabletLoginInput = z.infer<typeof TabletLoginInput>
