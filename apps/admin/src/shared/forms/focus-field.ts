/** Фокус на первое поле с ошибкой: на телефоне оно может быть выше экрана. */
export const focusField = (id: string): void => {
  document.getElementById(id)?.focus()
}
