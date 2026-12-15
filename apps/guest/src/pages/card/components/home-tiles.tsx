import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { useT } from '../../../shared/i18n/i18n-context'
import { ScanGlyph } from './card-header'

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
          <svg viewBox="0 0 24 24">
            <rect
              x="3"
              y="6"
              width="15"
              height="11"
              rx="2.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            <path
              d="M7 3.5h11.5A2.5 2.5 0 0 1 21 6v8.5M6.5 13.5h4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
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
          <ScanGlyph />
        </span>
        <span className="home-tile__label">{t('scan.title')}</span>
      </Link>
    </nav>
  )
}
