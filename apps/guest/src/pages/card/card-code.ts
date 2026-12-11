/** «482173» → «482 173»: шесть цифр подряд кассир на слух сбивает, по три — нет. */
export const formatCardCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`
