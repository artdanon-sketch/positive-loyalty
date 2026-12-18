import { useEffect, useState } from 'react'

/** Время для «ещё N минут»: тикает раз в десять секунд, а не берётся прямо в рендере. */
export const useNow = (): number => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now())
    }, 10_000)

    return () => {
      window.clearInterval(timer)
    }
  }, [])

  return now
}
