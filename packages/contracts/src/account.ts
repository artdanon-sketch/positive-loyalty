import { z } from 'zod'

/**
 * Свой аккаунт в бэк-офисе: сменить пароль, узнать, задан ли он.
 *
 * Отдельно от входа (`auth.ts`): вход публичен и по почте, а это — про уже вошедшего
 * сотрудника. Менять можно ТОЛЬКО свой пароль; чужой сбрасывает владелец сети в панели
 * платформы. docs/02, раздел 1.6.
 */
export const AccountState = z
  .object({
    /** Почта входа; null — у сотрудника её нет (вошёл из POSik или по PIN). */
    email: z.string().nullable(),
    /** Задан ли пароль. false — владелец вошёл из POSik и пароля ещё не ставил. */
    hasPassword: z.boolean(),
  })
  .strict()

export type AccountState = z.infer<typeof AccountState>

/**
 * Смена своего пароля. `currentPassword` не нужен, когда пароля ещё нет (владелец из
 * POSik задаёт первый): тогда менять нечего, а требовать «текущий» было бы тупиком.
 */
export const ChangePasswordInput = z
  .object({
    currentPassword: z.string().min(1).max(200).optional(),
    newPassword: z.string().min(8, 'Не короче восьми знаков').max(200),
  })
  .strict()

export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>
