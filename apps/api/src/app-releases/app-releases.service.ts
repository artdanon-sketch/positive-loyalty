import { Injectable, Logger } from '@nestjs/common'
import { AppReleaseResponse, type AndroidApp } from '@positive/contracts'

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

interface Cached {
  /** Неудача укорачивает срок: пересчитывается, когда пришёл ответ. */
  until: number
  readonly value: Promise<AppReleaseResponse | null>
}

@Injectable()
export class AppReleasesService {
  private readonly logger = new Logger(AppReleasesService.name)
  private readonly cache = new Map<AndroidApp, Cached>()
  /** Последний удачный ответ: GitHub прилёг — телефоны получают его, а не тишину. */
  private readonly lastGood = new Map<AndroidApp, AppReleaseResponse>()

  /** null — сборку ни разу не удалось прочитать: приложение промолчит. */
  latest(app: AndroidApp, now = Date.now()): Promise<AppReleaseResponse | null> {
    const hit = this.cache.get(app)

    if (hit !== undefined && now < hit.until) {
      return hit.value
    }

    // Обещание в кэше сразу, до ответа: десять одновременных запусков приложения
    // дают один поход на GitHub, а не десять.
    const entry: Cached = {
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

  private async download(app: AndroidApp): Promise<AppReleaseResponse | null> {
    const folder = `${RELEASES_BASE}/android-${app}/`

    try {
      const response = await fetch(`${folder}latest.json`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })

      if (!response.ok) {
        // 404 — релиз ещё ни разу не публиковали. Это не ошибка, а начальное состояние.
        return null
      }

      const parsed = AppReleaseResponse.safeParse(await response.json())

      // Ссылка обязана вести на APK этой же сборки в релизе этого приложения: плашка
      // отправляет человека ставить файл, и это единственное место, откуда мы согласны его брать.
      const fileBuild = parsed.success
        ? apkUrlPattern(app).exec(parsed.data.apkUrl)?.[1]
        : undefined
      if (!parsed.success || parsed.data.app !== app || Number(fileBuild) !== parsed.data.build) {
        this.logger.warn(`latest.json приложения ${app} не прошёл проверку`)
        return null
      }

      return parsed.data
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'неизвестная ошибка'
      this.logger.warn(`GitHub не отдал latest.json приложения ${app}: ${reason}`)
      return null
    }
  }
}
