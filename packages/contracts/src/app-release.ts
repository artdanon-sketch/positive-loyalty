import { z } from 'zod'

/**
 * Последняя сборка приложения для Android: `GET /v1/app-releases/:app`.
 *
 * ЗАЧЕМ. APK ставится мимо магазина, и сам он о новой версии не узнает: до 14.12.2026
 * владелец рассылал файл руками, а у гостей так и оставалась та сборка, что стояла.
 * Приложение спрашивает этот адрес и показывает плашку «Доступна новая версия · Обновить».
 *
 * Тот же объект CI кладёт файлом `latest.json` рядом с APK в GitHub Release
 * (`.github/workflows/android.yml`), сервер отдаёт его как есть, проверив схемой.
 * Секретов в нём нет и быть не может: адрес файла публичный.
 */
export const AndroidApp = z.enum(['guest', 'owner', 'cashier'])

export type AndroidApp = z.infer<typeof AndroidApp>

export const AppReleaseResponse = z
  .object({
    app: AndroidApp,
    /**
     * Номер сборки — номер запуска Actions. Он же `versionCode` Android: сравнивать
     * можно только целые, строка «1.10» против «1.9» сравнивается неверно.
     */
    build: z.number().int().positive(),
    /** Откуда скачать APK. Только https: по http файл подменяется по дороге. */
    apkUrl: z.url({ protocol: /^https$/ }),
  })
  .strict()

export type AppReleaseResponse = z.infer<typeof AppReleaseResponse>

/**
 * Предлагать ли обновление.
 *
 * Сборке без номера (собрано на машине, без CI) плашка не спрашивает вовсе —
 * иначе она висела бы у разработчика всегда (installedBuild() в приложениях).
 * `dismissed` — номер, на котором человек нажал «Позже»: молчим до следующей сборки,
 * а не навсегда.
 */
export const shouldOfferUpdate = (
  installed: number,
  latest: number,
  dismissed: number | null,
): boolean => latest > installed && (dismissed === null || latest > dismissed)
