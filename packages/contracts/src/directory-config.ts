import { z } from 'zod'

/**
 * Показывать ли заведение в списке «Заведения» приложения гостя. docs/02, разделы 2.4 и 5.6.9.
 *
 * Отдельным модулем от `venue-directory.ts`: настройка лежит в `Tenant.settings`
 * и разбирается `ProgramConfig`, а ответ списка берёт режим программы из `tenant.ts` —
 * одним файлом они замкнули бы импорты по кругу.
 *
 * ВЫКЛЮЧЕНО ПО УМОЛЧАНИЮ. Список общий на всю сеть: заведение, не давшее согласия,
 * в нём оказаться не должно — ни при подключении, ни от того, что владелец открыл
 * и сохранил соседний раздел настроек.
 */
export const DirectoryConfig = z
  .object({
    listed: z.boolean().default(false),
  })
  .strict()

export type DirectoryConfig = z.infer<typeof DirectoryConfig>

/** Что владелец сохраняет из бэк-офиса — без умолчаний: «не прислал» не значит «выключи». */
export const DirectorySettings = z
  .object({
    listed: z.boolean(),
  })
  .strict()

export type DirectorySettings = z.infer<typeof DirectorySettings>
