import { PAGE_TITLE } from '../config';

// The expected address of the public repository of this fork, to be confirmed when it is created
export const SOURCE_CODE_URL = 'https://github.com/gorbushkinadm/gorbushkin-web';
export const UNOFFICIAL_NOTICE = 'Неофициальный клиент. Работает на Telegram API';
export const SOURCE_CODE_LABEL = 'Исходный код';

const UPSTREAM_APP_NAME = 'Telegram';

// The login screen titles come from the server language pack, so they are renamed where strings are resolved
export function applyBranding(langKey: string, value: string) {
  if (langKey === 'AuthTitle') return PAGE_TITLE;
  if (langKey === 'LoginQRTitle') return value.replaceAll(UPSTREAM_APP_NAME, PAGE_TITLE);

  return value;
}
