import { env } from '../config/env'
import { isNativeApp } from '../config/platform'
import { insideTelegram } from '../telegram/mini-app'

import { isNativeGoogleAvailable } from './google-sign-in'

/**
 * Можно ли здесь войти через Google. В приложении — только родным модулем (в старом APK его
 * нет); внутри Telegram — нельзя вовсе: Google не пускает вход из встроенных вебвью
 * (`disallowed_useragent`), и кнопка вела бы в ошибку.
 */
export const googleWorksHere = (): boolean =>
  (env.VITE_GOOGLE_CLIENT_ID ?? '') !== '' &&
  !insideTelegram() &&
  (!isNativeApp() || isNativeGoogleAvailable())
