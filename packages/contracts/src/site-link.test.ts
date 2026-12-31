import { describe, expect, it } from 'vitest'

import { decodeSiteLinkStart, encodeSiteLinkStart, siteLinkCodeFromUrl } from './site-link'

const CODE = 'AbCdEfGhIjKlMnOpQr_-12'

describe('код привязки в ссылках', () => {
  it('Telegram: l_<код> туда и обратно; чужие параметры — null', () => {
    expect(decodeSiteLinkStart(encodeSiteLinkStart(CODE))).toBe(CODE)
    expect(decodeSiteLinkStart('l_short')).toBeNull()
    expect(decodeSiteLinkStart('uuid_ref_ABCDEFGH')).toBeNull()
    expect(decodeSiteLinkStart(null)).toBeNull()
  })

  it('страница /l/<код>, программа ?link=<код>, t.me ?startapp=l_<код>', () => {
    expect(siteLinkCodeFromUrl(`https://card.test/l/${CODE}`)).toBe(CODE)
    expect(siteLinkCodeFromUrl(`https://card.test/l/${CODE}/`)).toBe(CODE)
    expect(siteLinkCodeFromUrl(`positive-loyalty://open?link=${CODE}`)).toBe(CODE)
    expect(siteLinkCodeFromUrl(`https://t.me/bonusok_app_bot?startapp=l_${CODE}`)).toBe(CODE)
    expect(siteLinkCodeFromUrl('https://card.test/l/short')).toBeNull()
    expect(siteLinkCodeFromUrl('https://card.test/?venue=x')).toBeNull()
    expect(siteLinkCodeFromUrl(`https://card.test/?link=${CODE}<script>`)).toBeNull()
  })
})
