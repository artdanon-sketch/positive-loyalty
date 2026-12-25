/**
 * Как назвать устройство человеку: «Android, SM-S911B», «iPhone», «Windows, Chrome».
 *
 * Берётся из User-Agent, а не из тела запроса: подпись «Мой телефон» от чужого телефона
 * уговорила бы подтвердить его. Заголовок тоже подделывают, поэтому это подсказка, а не
 * доказательство, — решает владелец, который держит свой телефон в руках.
 */
const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]

const systemOf = (ua: string): string | null =>
  /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : null

/** Модель Android: `Linux; Android 14; SM-S911B Build/…`. «K» — браузер модель скрыл. */
const modelOf = (ua: string): string | null => {
  const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua)?.[1]?.trim()
  return model === undefined || model === 'K' || model === 'wv' ? null : model.slice(0, 40)
}

export const deviceLabel = (userAgent: string | null | undefined): string => {
  const ua = userAgent ?? ''
  const system = systemOf(ua)
  if (system === null) return 'Неизвестное устройство'

  const detail = modelOf(ua) ?? BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? null
  return detail === null ? system : `${system}, ${detail}`
}
