import { PAGE_TITLE } from '../config';

// The expected address of the public repository of this fork, to be confirmed when it is created
export const SOURCE_CODE_URL = 'https://github.com/gorbushkinadm/gorbushkin-web';
export const UNOFFICIAL_NOTICE = 'Неофициальный клиент. Работает на Telegram API';
export const SOURCE_CODE_LABEL = 'Исходный код';

// What upstream calls itself, the longest name first
const UPSTREAM_APP_NAMES = ['Telegram Web A', 'Telegram Web', 'Telegram'];
const UPSTREAM_WEB_NAMES = ['Telegram Web A', 'Telegram Web'];
const CYRILLIC_RE = /[а-яё]/i;

// Strings in which every "Telegram" is the app that shows them: the title of its login screen, its update
// button, what it cannot show or send, its local passcode, the permissions it asks the browser for
const SELF_NAMED_KEYS = new Set([
  'LoginQRTitle',
  'UpdateTelegram',
  'MessageUnsupported',
  'UnsupportedBlockMessage',
  'RemoveUnsupportedBlocksText',
  'LanguageUnknownCustomAlert',
  'SettingsPasscodeStart1',
  'SettingsPasscodeStart2',
  'PushPreviewsWhenLockedInfo',
  'CallCameraAccessNeeded',
  'CallMicrophoneAccessNeeded',
  'PermissionNoLocationPosition',
]);

// Strings that name the app as "Telegram Web" and speak of Telegram itself next to that
const WEB_NAMED_KEYS = new Set([
  'StoryUnsupported',
]);

// Strings that send the user to "our" mobile or desktop apps. Those apps are Telegram's, not this client's,
// and a new name would not make the sentence true, so it is said anew. The language packs come in many
// languages; the sellers this client is for read Russian, and everybody else gets English.
const OWN_TEXTS = new Map(Object.entries({
  PaymentsProvidesNotSupported: {
    en: `Sorry, ${PAGE_TITLE} does not support payments with this provider yet.\n`
      + 'Please use an official Telegram app to complete this payment.',
    ru: `${PAGE_TITLE} пока не поддерживает оплату через этого провайдера.\n`
      + 'Завершите оплату в официальном приложении Telegram.',
  },
  VideoUnsupportedDesktop: {
    en: `Unfortunately, this video can't be played in ${PAGE_TITLE}. `
      + 'Try opening it in the official Telegram **desktop app** instead.',
    ru: `К сожалению, это видео нельзя воспроизвести в ${PAGE_TITLE}. `
      + 'Попробуйте открыть его в официальном **приложении Telegram для компьютера**.',
  },
  VideoUnsupportedMobile: {
    en: `Unfortunately, this video can't be played in ${PAGE_TITLE}. `
      + 'Try opening it in the official Telegram **mobile app** instead.',
    ru: `К сожалению, это видео нельзя воспроизвести в ${PAGE_TITLE}. `
      + 'Попробуйте открыть его в официальном **мобильном приложении Telegram**.',
  },
}));

// The strings come from the language packs of Telegram, in which the app calls itself Telegram. They are
// renamed where strings are resolved, by their keys: a string that speaks of Telegram as of the service
// the client works with stays as it is.
export function applyBranding(langKey: string, value: string) {
  if (langKey === 'AuthTitle') return PAGE_TITLE;

  const ownText = OWN_TEXTS.get(langKey);
  if (ownText) return CYRILLIC_RE.test(value) ? ownText.ru : ownText.en;

  if (SELF_NAMED_KEYS.has(langKey)) return renameApp(value, UPSTREAM_APP_NAMES);
  if (WEB_NAMED_KEYS.has(langKey)) return renameApp(value, UPSTREAM_WEB_NAMES);

  return value;
}

function renameApp(value: string, names: string[]) {
  return names.reduce((result, name) => result.replaceAll(name, PAGE_TITLE), value);
}
