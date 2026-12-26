import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import { openOutside } from '../../shared/native/open-external'
import {
  askSiteBack,
  embedOrigin,
  forgetRefusal,
  readSiteMessage,
  rememberRefusal,
  withPromo,
  type OrderTarget,
} from '../../shared/order/embed'
import { useOrderTicket } from '../../shared/order/use-order-ticket'
import { ORDERS_QUERY_KEY } from '../card/hooks'

/** Страница загружена, а сайт молчит — показать себя он не дал или встроенного вида не знает. */
const SILENT_MS = 2_000
/** Сеть так и не привезла сайт. */
const LOST_MS = 25_000
/** Билет не пришёл за это время — открываем меню без узнавания гостя, а не ждём бесконечно. */
const TICKET_MS = 7_000
/** Сайт отозвался, но «нарисовано» не прислал — дальше прячет уже наша заставка. */
const DRAWN_MS = 10_000
/** Сайт не ответил на «назад» за это время — уходим сами: стрелка не должна молчать. */
const BACK_MS = 1_000

export type FramePhase = 'loading' | 'shown' | 'failed'

export interface Outside {
  readonly url: string
  readonly kind: 'pay' | 'link'
}

interface OrderFrame {
  /** `null` — билет ещё не пришёл. */
  readonly src: string | null
  readonly phase: FramePhase
  readonly onLoad: () => void
  readonly retry: () => void
  /** «Назад»: сайт закрывает слои по одному, закрывать нечего — уходим с экрана. */
  readonly back: () => void
  /** Что открыто (или не открылось) отдельным окном: оплату показываем всегда. */
  readonly outside: Outside | null
  readonly openAgain: () => void
  readonly forgetOutside: () => void
}

/** Разговор с сайтом во фрейме: билет, «готов», «нарисован», «заказ», «открой наружу», «закрой». */
export function useOrderFrame(
  target: OrderTarget,
  frame: RefObject<HTMLIFrameElement>,
  onClose: () => void,
): OrderFrame {
  const origin = embedOrigin(target.url) ?? ''
  const ticket = useOrderTicket(target.venueId, target.orderNumber)
  const queryClient = useQueryClient()
  const answered = useRef(false)
  const timer = useRef(0)
  const closesLayers = useRef(false)
  const backTimer = useRef(0)
  const [attempt, setAttempt] = useState(0)
  const [src, setSrc] = useState<string | null>(null)
  const [phase, setPhase] = useState<FramePhase>('loading')
  const [outside, setOutside] = useState<Outside | null>(null)

  // Обновлённый токен меняет функцию билета — это не повод перезагружать открытое меню.
  const issue = useRef(ticket)
  useEffect(() => {
    issue.current = ticket
  })

  const wait = useCallback((ms: number, then: () => void): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(then, ms)
  }, [])

  const refuse = useCallback((): void => {
    window.clearTimeout(timer.current)
    if (navigator.onLine) {
      rememberRefusal(origin)
    }
    setPhase('failed')
  }, [origin])

  useEffect(() => {
    let settled = false
    const show = (url: string): void => {
      if (settled) {
        return
      }
      settled = true
      setSrc(withPromo(url, target.promo))
      wait(LOST_MS, () => {
        setPhase('failed')
      })
    }
    if (issue.current === null) {
      show(target.url)
    } else {
      wait(TICKET_MS, () => {
        show(target.url)
      })
      // Билет с чужим адресом не откроем: фрейм ждёт сообщений только от `origin`.
      issue.current().then(
        (url) => {
          show(embedOrigin(url) === origin ? url : target.url)
        },
        () => {
          show(target.url)
        },
      )
    }
    return () => {
      settled = true
      window.clearTimeout(timer.current)
    }
  }, [attempt, origin, target.promo, target.url, wait])

  const open = useCallback(({ url, kind }: Outside): void => {
    void openOutside(url).then((opened) => {
      setOutside(kind === 'pay' || !opened ? { url, kind } : null)
    })
  }, [])

  useEffect(
    () => () => {
      window.clearTimeout(backTimer.current)
    },
    [],
  )

  const back = useCallback((): void => {
    const site = frame.current?.contentWindow ?? null
    if (phase !== 'shown' || site === null || !closesLayers.current) {
      onClose()
      return
    }
    // Ответа ещё ждём — второе нажатие ничего не добавит.
    if (backTimer.current !== 0) {
      return
    }
    backTimer.current = window.setTimeout(() => {
      backTimer.current = 0
      onClose()
    }, BACK_MS)
    askSiteBack(site, origin)
  }, [frame, onClose, origin, phase])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const message = readSiteMessage(event, origin, frame.current?.contentWindow ?? null)
      if (message === null) {
        return
      }
      switch (message.type) {
        case 'ready':
          answered.current = true
          closesLayers.current = message.back
          if (message.store) {
            forgetRefusal(origin)
            wait(DRAWN_MS, () => {
              setPhase('shown')
            })
          } else {
            refuse()
          }
          break
        case 'shown':
          if (answered.current) {
            window.clearTimeout(timer.current)
            setPhase('shown')
          }
          break
        case 'order':
          void queryClient.invalidateQueries({ queryKey: ORDERS_QUERY_KEY })
          break
        case 'open':
          open(message)
          break
        case 'paid':
          setOutside(null)
          break
        case 'close':
          onClose()
          break
        case 'back':
          // Ответ опоздал: по сроку уже ушли, второй раз не уходим.
          if (backTimer.current !== 0) {
            window.clearTimeout(backTimer.current)
            backTimer.current = 0
            if (!message.handled) {
              onClose()
            }
          }
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [frame, onClose, open, origin, queryClient, refuse, wait])

  return {
    src,
    phase,
    onLoad: useCallback(() => {
      if (!answered.current) {
        wait(SILENT_MS, refuse)
      }
    }, [refuse, wait]),
    retry: () => {
      answered.current = false
      setSrc(null)
      setPhase('loading')
      setAttempt((was) => was + 1)
    },
    back,
    outside,
    openAgain: () => {
      if (outside !== null) {
        open(outside)
      }
    },
    forgetOutside: () => {
      setOutside(null)
    },
  }
}
