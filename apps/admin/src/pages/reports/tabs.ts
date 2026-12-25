/**
 * Вкладки раздела «Отчёты». docs/11, раздел 2 · У7, У8.
 *
 * Вкладка живёт в адресе (`/reports?tab=rfm`): ссылку «посмотри RFM» можно
 * переслать управляющему, а возврат из списка гостей приводит туда же, откуда ушли.
 * Подписи и порядок полосы — в app/sections.ts.
 * Неизвестная вкладка в адресе — «Клиенты», а не пустой экран.
 */

export const REPORT_TABS = ['customers', 'top', 'operations', 'rfm', 'staff', 'channels'] as const

export type ReportTab = (typeof REPORT_TABS)[number]

export const DEFAULT_REPORT_TAB: ReportTab = 'customers'

export const tabFromParams = (params: URLSearchParams): ReportTab =>
  REPORT_TABS.find((tab) => tab === params.get('tab')) ?? DEFAULT_REPORT_TAB
