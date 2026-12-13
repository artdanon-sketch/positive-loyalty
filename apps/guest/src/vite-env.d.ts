/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string
  /** 'true' в сборке для мобильного приложения. Управляет настройкой адреса сервера. */
  readonly VITE_NATIVE?: string
  /** Номер сборки APK — номер запуска Actions (android.yml). Пусто в вебе и в локальной сборке. */
  readonly VITE_APP_BUILD?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
