/** «4827 1093»: восемь цифр подряд читают и диктуют с ошибками. */
export const spaced = (code: string): string =>
  code.length > 4 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
