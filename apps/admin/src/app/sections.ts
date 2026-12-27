import type { TranslationKey } from '../shared/i18n'
import type { NavIconName } from './nav-icon'

/**
 * Разделы бэк-офиса: восемь пунктов вместо тринадцати (вид «День», 25.12.2026).
 *
 * СВЕРНУТО МЕНЮ, А НЕ ВОЗМОЖНОСТИ. Адреса прежние — закладки и ссылки из писем
 * работают, — а близкие экраны собраны одной полосой вкладок (section-tabs.tsx).
 *
 * `ownerOnly` — вежливость, а не защита: настоящий запрет стоит на API, а пункт,
 * который ответит отказом, учит не доверять интерфейсу (матрица прав — docs/05).
 */

export interface SectionPage {
  readonly to: string
  readonly label: TranslationKey
  readonly ownerOnly?: boolean
  /** Вкладка есть только у заведения с карточкой посещений: остальным она ни о чём. */
  readonly visitCard?: boolean
  /** Экран только про баллы: заведению с одной карточкой посещений он ни о чём. */
  readonly points?: boolean
}

export interface Section {
  readonly key: SectionKey
  readonly label: TranslationKey
  readonly icon: NavIconName
  /** Экраны раздела. Первый доступный роли — тот, что открывает пункт меню. */
  readonly pages: readonly SectionPage[]
}

export type SectionKey =
  'overview' | 'guests' | 'reviews' | 'offers' | 'reports' | 'partners' | 'venue' | 'pos'

export const SECTIONS: readonly Section[] = [
  {
    key: 'overview',
    label: 'nav.overview',
    icon: 'overview',
    pages: [{ to: '/', label: 'nav.overview' }],
  },
  {
    key: 'guests',
    label: 'nav.guests',
    icon: 'guests',
    pages: [{ to: '/guests', label: 'nav.guests' }],
  },
  {
    key: 'reviews',
    label: 'nav.reviews',
    icon: 'reviews',
    pages: [{ to: '/reviews', label: 'nav.reviews' }],
  },
  {
    key: 'offers',
    label: 'nav.offers',
    icon: 'offers',
    pages: [
      { to: '/offers', label: 'offers.tab.offers' },
      { to: '/offers?tab=certificates', label: 'offers.tab.certificates' },
      { to: '/catalog', label: 'nav.catalog', ownerOnly: true, points: true },
      { to: '/visit-card', label: 'nav.visitCard', visitCard: true },
    ],
  },
  {
    key: 'reports',
    label: 'nav.reports',
    icon: 'reports',
    pages: [
      { to: '/reports', label: 'reports.tab.customers' },
      { to: '/reports?tab=top', label: 'reports.tab.top' },
      { to: '/reports?tab=operations', label: 'reports.tab.operations', points: true },
      { to: '/reports?tab=rfm', label: 'reports.tab.rfm' },
      { to: '/reports?tab=staff', label: 'reports.tab.staff' },
      { to: '/reports?tab=channels', label: 'reports.tab.channels' },
      { to: '/operations', label: 'nav.operations', points: true },
    ],
  },
  {
    key: 'partners',
    label: 'nav.partners',
    icon: 'partners',
    pages: [
      { to: '/partners', label: 'partners.tab.mine' },
      { to: '/partners?tab=catalog', label: 'partners.tab.catalog' },
      { to: '/bloggers', label: 'nav.bloggers' },
    ],
  },
  {
    key: 'venue',
    label: 'nav.venue',
    icon: 'venue',
    pages: [
      { to: '/settings', label: 'nav.settings', ownerOnly: true },
      { to: '/team', label: 'nav.team', ownerOnly: true },
      { to: '/sale-kinds', label: 'nav.saleKinds' },
    ],
  },
  {
    key: 'pos',
    label: 'nav.pos',
    icon: 'pos',
    pages: [{ to: '/pos', label: 'nav.pos' }],
  },
]

/** Четыре раздела под большим пальцем; остальное — за «Ещё». */
export const PHONE_SECTIONS: readonly SectionKey[] = ['overview', 'guests', 'reviews', 'offers']

export const pagesFor = (section: Section, isOwner: boolean): readonly SectionPage[] =>
  section.pages.filter((page) => page.ownerOnly !== true || isOwner)

const pathOf = (to: string): string => to.split('?')[0] ?? to

const covers = (path: string, pathname: string): boolean =>
  path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)

/** Раздел, которому принадлежит адрес: `/partners/42` и `/bloggers` — это «Партнёры». */
export const sectionOf = (pathname: string): Section | undefined =>
  SECTIONS.find((section) => section.pages.some((page) => covers(pathOf(page.to), pathname)))

/** Какая вкладка раздела открыта. Незнакомый `?tab=` экран читает как первую — и полоса тоже. */
export const openPage = (
  pages: readonly SectionPage[],
  pathname: string,
  search: string,
): SectionPage | undefined => {
  const own = (page: SectionPage): string | null =>
    new URLSearchParams(page.to.split('?')[1] ?? '').get('tab')
  const here = pages.filter((page) => covers(pathOf(page.to), pathname))
  const tab = new URLSearchParams(search).get('tab')

  return here.find((page) => own(page) === tab) ?? here.find((page) => own(page) === null)
}
