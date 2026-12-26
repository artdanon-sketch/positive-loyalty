import { describe, expect, it } from 'vitest'

import { openPage, pagesFor, SECTIONS, sectionOf } from './sections'

describe('Разделы меню', () => {
  it('НИ ОДИН ПРЕЖНИЙ АДРЕС НЕ ПОТЕРЯН: КАЖДЫЙ ПРИНАДЛЕЖИТ РАЗДЕЛУ', () => {
    const before = {
      '/': 'overview',
      '/guests': 'guests',
      '/reviews': 'reviews',
      '/offers': 'offers',
      '/offers/new': 'offers',
      '/offers/special': 'offers',
      '/catalog': 'offers',
      '/visit-card': 'offers',
      '/reports': 'reports',
      '/operations': 'reports',
      '/partners': 'partners',
      '/partners/42': 'partners',
      '/bloggers': 'partners',
      '/settings': 'venue',
      '/settings/security': 'venue',
      '/team': 'venue',
      '/sale-kinds': 'venue',
      '/pos': 'pos',
    }

    for (const [path, section] of Object.entries(before)) {
      expect(sectionOf(path)?.key, path).toBe(section)
    }
  })

  it('незнакомая вкладка в ссылке открывает первую', () => {
    const reports = SECTIONS.find((section) => section.key === 'reports')
    const pages = reports === undefined ? [] : pagesFor(reports, true)

    expect(openPage(pages, '/reports', '?tab=rfm')?.to).toBe('/reports?tab=rfm')
    expect(openPage(pages, '/reports', '?tab=nope')?.to).toBe('/reports')
    expect(openPage(pages, '/operations', '')?.to).toBe('/operations')
  })
})
