import { isNativeApp } from './platform'

/** Публичный адрес карты гостя. Тот же, что `GUEST_URL` бэк-офиса: переезжают вместе. */
const PUBLIC_CARD_URL = 'https://positive-guest.pages.dev'

/**
 * Адрес карты для ссылок НАРУЖУ — тех, что гость отправит другу.
 *
 * В приложении брать `window.location.origin` нельзя: страница там живёт на
 * `https://localhost`, то есть на самом телефоне, и друг такую ссылку не откроет
 * (владелец, 16.12.2026: «Что за сылка локал хост?»). В вебе адрес страницы и есть
 * публичный — он верен и на своём домене, и на стенде.
 */
export const publicCardUrl = (): string =>
  isNativeApp() ? PUBLIC_CARD_URL : window.location.origin
