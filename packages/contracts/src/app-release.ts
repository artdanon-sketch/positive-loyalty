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

/**
 * Последняя веб-сборка приложения: `GET /v1/app-releases/:app/web`.
 *
 * Экраны приезжают отдельно от APK (владелец 16.12.2026: «хотелось бы чтобы было как в
 * посике»): оболочка скачивает архив, сверяет подпись с собственной и открывает новые
 * экраны без установки. Файл пишет `apps/mobile/scripts/pack-web.sh`.
 *
 * Отдельный адрес, а не новые поля в `AppReleaseResponse`: у той схемы `.strict()`, и
 * сборки, стоящие на телефонах, от лишнего поля перестали бы видеть обновления.
 */
const WebReleaseFields = {
  app: AndroidApp,
  /** Тот же счёт, что у APK: номер запуска Actions. */
  build: z.number().int().positive(),
  /** Какая оболочка нужна этим экранам — `positive.shell` в AndroidManifest.xml. */
  shell: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Подпись ключом APK. Проверяет её телефон, а не сервер: сервер лишь посредник. */
  signature: z.string().regex(/^(?:[0-9a-f]{2})+$/),
}

/** Описание сборки, как его кладёт CI. */
export const WebReleaseManifest = z.object(WebReleaseFields)

export type WebReleaseManifest = z.infer<typeof WebReleaseManifest>

/**
 * ⚠ Без `.strict()` намеренно: этот ответ читают сборки, уже стоящие на телефонах. Строгая
 * схема на первом же новом поле оставила бы их без обновлений навсегда.
 */
export const WebReleaseResponse = z.object({
  ...WebReleaseFields,
  /** Откуда скачать архив. Даёт сервер, а не APK: переедет хранилище — телефоны не заметят. */
  url: z.url({ protocol: /^https$/ }),
})

export type WebReleaseResponse = z.infer<typeof WebReleaseResponse>

/** Что говорит о себе оболочка (`LiveUpdatePlugin.state`). */
export const ShellState = z.object({
  shell: z.number().int().positive(),
  /** Сборка, которая не запустилась и была откачена; 0 — такой не было. */
  failedBuild: z.number().int().nonnegative(),
})

export type ShellState = z.infer<typeof ShellState>

/** `web` — обновляется одной кнопкой; `apk` — нужна установка файла. */
export type AppUpdate =
  | { readonly kind: 'web'; readonly build: number; readonly release: WebReleaseResponse }
  | { readonly kind: 'apk'; readonly build: number; readonly apkUrl: string }

/**
 * Чем обновить приложение; null — нечем или незачем.
 *
 * Установку APK предлагаем, только когда без неё никак: оболочка старая и обновлять экраны
 * не умеет (`shell` — null) либо новым экранам нужна оболочка новее стоящей.
 */
export async function findAppUpdate({
  installed,
  shell,
  fetchWeb,
  fetchApk,
}: {
  installed: number
  shell: ShellState | null
  fetchWeb: () => Promise<WebReleaseResponse | null>
  fetchApk: () => Promise<AppReleaseResponse | null>
}): Promise<AppUpdate | null> {
  if (shell !== null) {
    const web = await fetchWeb()

    if (web === null || web.build <= installed || web.build === shell.failedBuild) {
      return null
    }
    if (web.shell <= shell.shell) {
      return { kind: 'web', build: web.build, release: web }
    }
  }

  const apk = await fetchApk()

  return apk !== null && apk.build > installed
    ? { kind: 'apk', build: apk.build, apkUrl: apk.apkUrl }
    : null
}
