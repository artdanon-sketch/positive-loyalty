import { useLayoutEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { useAuth } from '../shared/auth/auth-context'
import { useT } from '../shared/i18n'
import { usePointsOn, useVisitCardOn } from '../pages/visit-card/hooks'
import { openPage, pagesFor, SECTIONS } from './sections'
import type { SectionKey } from './sections'

/**
 * Вкладки раздела: одна полоса на всех его экранах, даже если у них разные адреса.
 *
 * Ссылки, а не кнопки: вкладку можно открыть в соседнем окне и переслать.
 * Роли доступен один экран (менеджеру в «Заведении») — полосы нет.
 */
export function SectionTabs({ section }: { section: SectionKey }): ReactElement | null {
  const t = useT()
  const isOwner = useAuth().session?.subject.role === 'OWNER'
  const { pathname, search } = useLocation()
  const visitCard = useVisitCardOn(section === 'offers')
  const points = usePointsOn(section === 'offers' || section === 'reports')
  const openRef = useRef<HTMLAnchorElement>(null)

  // На телефоне полоса длиннее экрана: открытая вкладка обязана быть видна.
  useLayoutEffect(() => {
    const link = openRef.current
    const strip = link?.closest('.tabs')

    if (link && strip) {
      strip.scrollLeft = link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2
    }
  }, [pathname, search])

  const current = SECTIONS.find((item) => item.key === section)
  const pages =
    current === undefined
      ? []
      : pagesFor(current, isOwner).filter(
          (page) => (page.visitCard !== true || visitCard) && (page.points !== true || points),
        )

  if (current === undefined || pages.length < 2) {
    return null
  }

  const open = openPage(pages, pathname, search)

  return (
    <nav className="tabs" aria-label={t(current.label)}>
      {pages.map((page) => {
        const isOpen = page === open

        return (
          <Link
            key={page.to}
            ref={isOpen ? openRef : null}
            className={isOpen ? 'tabs__tab tabs__tab--on' : 'tabs__tab'}
            to={page.to}
            aria-current={isOpen ? 'page' : undefined}
          >
            {t(page.label)}
          </Link>
        )
      })}
    </nav>
  )
}
