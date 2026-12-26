import { afterAll, beforeAll, expect, it } from 'vitest'

import { as, draft, network, openStand, type Stand } from './surveys-context'

/** Выключатель `SURVEYS_ENABLED`: пока отправлять опросы некому, раздела нет. */

let stand: Stand

beforeAll(async () => {
  stand = await openStand(false)
}, 60_000)

afterAll(() => stand.close())

it('РАЗДЕЛ ЗАКРЫТ — 404 ДАЖЕ ВЛАДЕЛЬЦУ, И В БАЗЕ НИЧЕГО', async () => {
  const { venues, person } = await network(stand.owner, 1)
  const { tenantId, staffId } = venues[0]!
  const me = as(stand, tenantId, 'OWNER', staffId, person)

  expect((await me('get', '')).status).toBe(404)
  expect((await me('get', '/options')).status).toBe(404)
  expect((await me('post', '', draft([tenantId]))).status).toBe(404)
  expect(await stand.owner.survey.count({ where: { tenantId } })).toBe(0)
})
