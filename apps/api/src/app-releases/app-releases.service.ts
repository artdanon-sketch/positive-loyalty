import { Injectable, Logger } from '@nestjs/common'
import {
  AppReleaseResponse,
  WebReleaseManifest,
  type AndroidApp,
  type WebReleaseResponse,
} from '@positive/contracts'
import type { ZodType } from 'zod'

/**
 * Где лежат APK: GitHub Release с постоянным тегом на каждое приложение
 * (`android-guest`, `android-owner`, `android-cashier`). CI после ручной сборки кладёт
 * туда `positive-<app>-<N>.apk`, затем `latest.json` (`.github/workflows/android.yml`,
 * задача `publish`).
 *
 * ПОЧЕМУ СЕРВЕР ПОСРЕДНИКОМ, А НЕ ТЕЛЕФОН НАПРЯМУЮ.
 * - Файл релиза отдаётся через переадресацию github.com без CORS-заголовков —
 *   вебвью прочитать `latest.json` сам не может.
 * - api.github.com с CORS есть, но без токена даёт 60 запросов в час на адрес,
 *   а у тайских операторов один адрес на тысячи абонентов (CGNAT).
 * - Наш API приложение и так знает (адрес меняется на экране входа), CORS для
 *   оболочки Capacitor уже открыт. Сервер ходит на GitHub раз в 10 минут на приложение.
 * Скачивание самого APK идёт по прямой ссылке в системном браузере — там CORS не участвует.
 *
 * Рядом лежат и экраны отдельно от APK: `positive-<app>-web-<N>.zip` и его описание
 * `positive-<app>-web.json`. Архив скачивает оболочка сама и верит его подписи, а не нам.
 *
 * Репозиторий публичный, вход не нужен ни серверу, ни телефону.
 */

/**
 * Единственное место с именем репозитория в API. CI берёт его из `$GITHUB_REPOSITORY`:
 * переименовали или перенесли репозиторий — поправь здесь, иначе плашка замолчит
 * (ссылки из нового релиза не пройдут проверку `apkUrlPattern`).
 */
export const RELEASES_REPO = 'artdanon-sketch/positive-loyalty'

export const RELEASES_BASE = `https://github.com/${RELEASES_REPO}/releases/download`

/**
 * Единственная допустимая ссылка на APK: релиз этого приложения и файл с номером сборки.
 * Точный шаблон, а не «начинается с»: `..` и `%2e` в хвосте увели бы в чужой релиз.
 */
const apkUrlPattern = (app: AndroidApp): RegExp =>
  new RegExp(
    `^${RELEASES_BASE.replaceAll('.', '\\.')}/android-${app}/positive-${app}-(\\d+)\\.apk$`,
  )

/** Успешный ответ живёт 10 минут: новая сборка дойдёт до телефонов с этой задержкой. */
const FRESH_MS = 10 * 60_000
/** Неудачу помним минуту: GitHub лежит — не долбим его каждым запуском приложения. */
const FAILED_MS = 60_000
const TIMEOUT_MS = 5_000

interface Cached<T> {
  /** Неудача укорачивает срок: пересчитывается, когда пришёл ответ. */
  until: number
  readonly value: Promise<T | null>
}

/** Один файл выпуска: кэш на каждое приложение и последний удачный ответ. */
class CachedFile<T> {
  private readonly cache = new Map<AndroidApp, Cached<T>>()
  /** GitHub прилёг — телефоны получают последний удачный ответ, а не тишину. */
  private readonly lastGood = new Map<AndroidApp, T>()

  constructor(private readonly download: (app: AndroidApp) => Promise<T | null>) {}

  get(app: AndroidApp, now: number): Promise<T | null> {
    const hit = this.cache.get(app)

    if (hit !== undefined && now < hit.until) {
      return hit.value
    }

    // Обещание в кэше сразу, до ответа: десять одновременных запусков приложения
    // дают один поход на GitHub, а не десять.
    const entry: Cached<T> = {
      until: now + FRESH_MS,
      value: this.download(app).then((fresh) => {
        if (fresh !== null) {
          this.lastGood.set(app, fresh)
          return fresh
        }
        entry.until = now + FAILED_MS
        return this.lastGood.get(app) ?? null
      }),
    }
    this.cache.set(app, entry)

    return entry.value
  }
}

@Injectable()
export class AppReleasesService {
  private readonly logger = new Logger(AppReleasesService.name)
  private readonly apk = new CachedFile((app) =>
    // Ссылка обязана вести на APK этой же сборки в релизе этого приложения: плашка
    // отправляет человека ставить файл, и это единственное место, откуда мы согласны его брать.
    this.download(
      app,
      'latest.json',
      AppReleaseResponse,
      (release) => Number(apkUrlPattern(app).exec(release.apkUrl)?.[1]) === release.build,
    ),
  )
  private readonly web = new CachedFile(async (app): Promise<WebReleaseResponse | null> => {
    const manifest = await this.download(app, `positive-${app}-web.json`, WebReleaseManifest)

    return (
      manifest && {
        ...manifest,
        url: `${RELEASES_BASE}/android-${app}/positive-${app}-web-${String(manifest.build)}.zip`,
      }
    )
  })

  /** null — сборку ни разу не удалось прочитать: приложение промолчит. */
  latest(app: AndroidApp, now = Date.now()): Promise<AppReleaseResponse | null> {
    return this.apk.get(app, now)
  }

  /** То же для экранов, которые ставятся без APK. */
  latestWeb(app: AndroidApp, now = Date.now()): Promise<WebReleaseResponse | null> {
    return this.web.get(app, now)
  }

  private async download<T extends { app: AndroidApp }>(
    app: AndroidApp,
    file: string,
    schema: ZodType<T>,
    trusted: (release: T) => boolean = () => true,
  ): Promise<T | null> {
    try {
      const response = await fetch(`${RELEASES_BASE}/android-${app}/${file}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })

      if (!response.ok) {
        // 404 — релиз ещё ни разу не публиковали. Это не ошибка, а начальное состояние.
        return null
      }

      const parsed = schema.safeParse(await response.json())

      if (!parsed.success || parsed.data.app !== app || !trusted(parsed.data)) {
        this.logger.warn(`${file} приложения ${app} не прошёл проверку`)
        return null
      }

      return parsed.data
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'неизвестная ошибка'
      this.logger.warn(`GitHub не отдал ${file} приложения ${app}: ${reason}`)
      return null
    }
  }
}
