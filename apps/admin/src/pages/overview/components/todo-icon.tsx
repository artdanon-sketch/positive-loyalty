import type { ReactElement } from 'react'

import type { TodoIcon } from '../todo'

const PATHS: Readonly<Record<TodoIcon, string>> = {
  sleep: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM12 7.5V12l3 2',
  clock: 'M4 20V9M9.3 20v-6M14.6 20v-9M20 20V5',
  chat: 'M4 5.5h16v11h-9L7 20v-3.5H4z',
  cake: 'M4 20v-8h16v8zM4 15.5c2.7 2 5.3-2 8 0s5.3 2 8 0M12 12V8M12 5.5v-1',
  gift: 'M4 9.5h16v4H4zM5.5 13.5v7h13v-7M12 9.5v11M12 9.5c-3 0-5-1-5-3s3.5-3 5 3c1.5-6 5-5 5-3s-2 3-5 3',
  receipt: 'M7 3.5h10a1 1 0 0 1 1 1V20l-3-2-3 2-3-2-3 2V4.5a1 1 0 0 1 1-1ZM9 8.5h6M9 12.5h6',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  pencil: 'M4 20l1-4.5L16 4.5 19.5 8 8.5 19z',
}

/** Значок дела. Смысл — в тексте рядом, поэтому от диктора скрыт. */
export function TodoGlyph({ name }: { name: TodoIcon }): ReactElement {
  return (
    <svg
      className="todo__icon"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
