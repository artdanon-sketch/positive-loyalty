import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { LanguageProvider } from '../../../shared/i18n'
import { ChannelSettingsSection } from './channel-settings'

/**
 * Вторая ссылка источника — для Telegram (решение владельца 15.12.2026: основной
 * вход гостя — мини-приложение, приложения в магазинах нет). Хуки подменены:
 * здесь проверяется экран, маршрут имени бота — в channels.integration-spec.
 */

const TENANT = '33333333-3333-4333-8333-333333333333'
const bot = vi.hoisted(() => ({ username: null as string | null }))

vi.mock('../../../shared/auth/auth-context', () => ({
  useAuth: () => ({ session: { subject: { tenantId: TENANT } } }),
}))

vi.mock('../channel-hooks', () => ({
  useChannels: () => ({
    isPending: false,
    isError: false,
    data: [{ id: 'c1', name: 'Табличка на столе', code: 'TBR2K7QX', isActive: true }],
  }),
  useChannelTelegramBot: () => ({ data: { botUsername: bot.username } }),
  useCreateChannel: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
  useUpdateChannel: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
}))

describe('Источники: ссылка для Telegram', () => {
  it('БОТ НАСТРОЕН — У ИСТОЧНИКА ВТОРАЯ ССЫЛКА t.me/<бот>?startapp=<заведение>_src_<код>', () => {
    bot.username = 'positive_card_bot'
    render(
      <LanguageProvider>
        <ChannelSettingsSection />
      </LanguageProvider>,
    )

    expect(
      screen.getByDisplayValue(`https://t.me/positive_card_bot?startapp=${TENANT}_src_TBR2K7QX`),
    ).toBeInTheDocument()
    expect(screen.getByDisplayValue(/\?venue=.*&src=TBR2K7QX$/)).toBeInTheDocument()
  })

  it('бота нет — только обычная ссылка, нерабочую не показываем', () => {
    bot.username = null
    render(
      <LanguageProvider>
        <ChannelSettingsSection />
      </LanguageProvider>,
    )

    expect(screen.queryByDisplayValue(/t\.me/)).toBeNull()
    expect(screen.getAllByRole('textbox', { name: /Ссылка/ })).toHaveLength(1)
  })
})
