import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { CardsIcon, ScanIcon } from '../../../shared/icons'
import { useT } from '../../../shared/i18n/i18n-context'

/**
 * Плитки под картой: «Мои карты», «Подарки», «Сканер» (у UDS — карусель «Мой QR-код ·
 * Мои компании · Мои сертификаты»). QR у нас — кнопка «Показать код» прямо под картой,
 * повторять его плиткой незачем. Плитки — короткий путь, а не единственный: то же есть
 * в нижнем меню и профиле.
 */
export function HomeTiles({ cards, gifts }: { cards: number; gifts: number }): ReactElement {
  const t = useT()

  return (
    <nav className="home-tiles" aria-label={t('home.tiles')}>
      <Link className="home-tile" to="/cards">
        <span className="home-tile__art" aria-hidden="true">
          <CardsIcon />
        </span>
        <span className="home-tile__label">{t('nav.cards')}</span>
        <span className="home-tile__count" data-numeric="">
          {cards}
        </span>
      </Link>
      <Link className="home-tile" to="/gifts">
        <span className="home-tile__art home-tile__art--gifts" aria-hidden="true" />
        <span className="home-tile__label">{t('gifts.title')}</span>
        {gifts > 0 ? (
          <span className="home-tile__count home-tile__count--hot" data-numeric="">
            {gifts}
          </span>
        ) : null}
      </Link>
      <Link className="home-tile" to="/scan">
        <span className="home-tile__art home-tile__art--scan" aria-hidden="true">
          <ScanIcon />
        </span>
        <span className="home-tile__label">{t('scan.title')}</span>
      </Link>
    </nav>
  )
}
