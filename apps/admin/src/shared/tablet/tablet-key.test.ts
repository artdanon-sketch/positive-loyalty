import { describe, expect, it } from 'vitest'

import { tabletCodeFrom } from './tablet-key'

describe('Код планшета', () => {
  it('из ссылки QR берётся код, набранное руками — как есть', () => {
    expect(tabletCodeFrom('https://admin.example/tablet#code=ABCD2345')).toBe('ABCD2345')
    expect(tabletCodeFrom('abcd 2345')).toBe('abcd 2345')
  })

  it('чужая ссылка с решёткой кодом не считается', () => {
    expect(tabletCodeFrom('https://admin.example/from-pos#ticket=x')).toBe('')
  })
})
