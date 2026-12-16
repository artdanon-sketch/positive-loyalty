/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string
  /** 'true' в сборке для мобильного приложения. Управляет настройкой адреса сервера. */
  readonly VITE_NATIVE?: string
  /** Номер сборки APK — номер запуска Actions (android.yml). Пусто в вебе и в локальной сборке. */
  readonly VITE_APP_BUILD?: string
  /** '1' — в APK вшит Firebase (google-services.json). Без него модуль уведомлений роняет приложение. */
  readonly VITE_PUSH_NATIVE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
