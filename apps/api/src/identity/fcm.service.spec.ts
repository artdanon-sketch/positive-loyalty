import { createVerify, generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { parseServiceAccount, signAssertion } from './fcm.service'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
const account = {
  project_id: 'positive-test',
  client_email: 'push@positive-test.iam.gserviceaccount.com',
  private_key: privateKey,
}

describe('Ключ Firebase', () => {
  it('JSON целиком и он же в base64; пусто и мусор — выключено, а не падение', () => {
    const json = JSON.stringify({ ...account, type: 'service_account' })
    expect(parseServiceAccount(json)).toEqual(account)
    expect(parseServiceAccount(Buffer.from(json).toString('base64'))).toEqual(account)
    expect(parseServiceAccount('')).toBeNull()
    expect(parseServiceAccount('не ключ')).toBeNull()
    expect(parseServiceAccount('{"project_id":"x"}')).toBeNull()
  })

  it('заявка на токен подписана этим ключом и живёт час', () => {
    const [head = '', body = '', signature = ''] = signAssertion(account, 1_800_000_000).split('.')
    expect(
      createVerify('RSA-SHA256')
        .update(`${head}.${body}`)
        .verify(publicKey, signature, 'base64url'),
    ).toBe(true)
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toMatchObject({
      iss: account.client_email,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    })
  })
})
