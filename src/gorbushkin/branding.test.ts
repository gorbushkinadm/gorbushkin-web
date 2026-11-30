import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { describe, expect, test } from 'vitest';

import { PAGE_TITLE } from '../config';
import { applyBranding } from './branding';

const ROOT_DIR = process.cwd();
const FALLBACK_STRING_RE = /^"([^"]+)" = "(.*)";$/;
// The ways the English strings of upstream name the app itself
const SELF_NAME_RES = [
  /Telegram Web/,
  /web version of Telegram/,
  /Telegram needs access/,
  /Telegram is locked/,
  /^Update Telegram$/,
  /Log in to Telegram by/,
  /\bour \**(?:mobile|desktop|native) (?:apps?|clients?)/,
];

function readFallbackStrings() {
  const source = readFileSync(resolve(ROOT_DIR, 'src/assets/localization/fallback.strings'), 'utf8');

  return source.split('\n').flatMap((line): [string, string][] => {
    const [, key, value] = line.match(FALLBACK_STRING_RE) || [];

    return key ? [[key, value]] : [];
  });
}

function getIsSelfNamed(value: string) {
  return SELF_NAME_RES.some((selfNameRe) => selfNameRe.test(value));
}

describe('Login screen branding', () => {
  test('Replaces the app name title', () => {
    expect(applyBranding('AuthTitle', 'Telegram')).toBe(PAGE_TITLE);
  });

  test.each([
    ['Log in to Telegram by QR Code', `Log in to ${PAGE_TITLE} by QR Code`],
    ['Вход в Telegram по QR-коду', `Вход в ${PAGE_TITLE} по QR-коду`],
  ])('Renames the app in "%s"', (value, expected) => {
    expect(applyBranding('LoginQRTitle', value)).toBe(expected);
  });

  test('Keeps other strings intact', () => {
    expect(applyBranding('LoginQRHelp1', 'Open Telegram on your phone')).toBe('Open Telegram on your phone');
  });
});

describe('Strings in which the app names itself', () => {
  test.each([
    ['UpdateTelegram', 'Update Telegram', `Update ${PAGE_TITLE}`],
    ['UpdateTelegram', 'Обновить Telegram', `Обновить ${PAGE_TITLE}`],
    [
      'MessageUnsupported',
      'This message is not supported on the web version of Telegram',
      `This message is not supported on the web version of ${PAGE_TITLE}`,
    ],
    [
      'LanguageUnknownCustomAlert',
      'Unfortunately, this language pack ({language}) doesn\'t contain data for Telegram Web A.',
      `Unfortunately, this language pack ({language}) doesn't contain data for ${PAGE_TITLE}.`,
    ],
    [
      'SettingsPasscodeStart2',
      'Note: if you forget your local passcode, you\'ll need to log out of Telegram Web A and log in again.',
      `Note: if you forget your local passcode, you'll need to log out of ${PAGE_TITLE} and log in again.`,
    ],
    [
      'CallMicrophoneAccessNeeded',
      'Telegram needs access to your microphone to make calls',
      `${PAGE_TITLE} needs access to your microphone to make calls`,
    ],
    [
      'PushPreviewsWhenLockedInfo',
      'Show chat names and message text in background notifications, even when Telegram is locked.',
      `Show chat names and message text in background notifications, even when ${PAGE_TITLE} is locked.`,
    ],
  ])('Renames the app in "%s"', (key, value, expected) => {
    expect(applyBranding(key, value)).toBe(expected);
  });

  test('Leaves Telegram itself alone next to the name of the app', () => {
    const value = 'This story is not supported in Telegram Web A. Try viewing it in the Telegram app.';

    expect(applyBranding('StoryUnsupported', value))
      .toBe(`This story is not supported in ${PAGE_TITLE}. Try viewing it in the Telegram app.`);
  });

  test.each([
    'PaymentsProvidesNotSupported', 'VideoUnsupportedDesktop', 'VideoUnsupportedMobile',
  ])('Sends nobody to "our" apps from "%s", in English or in Russian', (key) => {
    const english = applyBranding(key, 'Please use one of our mobile apps to complete this payment.');
    const russian = applyBranding(key, 'Пожалуйста, используйте одно из наших мобильных приложений.');

    expect(english).toContain(PAGE_TITLE);
    expect(english).toMatch(/official Telegram/);
    expect(english).not.toMatch(/\bour\b/);
    expect(russian).toContain(PAGE_TITLE);
    expect(russian).toMatch(/официальном .*Telegram/);
    expect(russian).not.toMatch(/наш/);
    expect(russian).not.toBe(english);
  });

  test.each([
    ['TelegramPremium', 'Telegram Premium'],
    ['MenuTelegramFaq', 'Telegram FAQ'],
    ['Telegram', 'Telegram'],
    ['ContactJoined', 'Contact joined Telegram'],
    ['SentAppCode', 'We\'ve sent the code to the **Telegram** app on your other device.'],
    ['UnofficialSecurityRisk', '{peer} uses an unofficial Telegram client — messages to this user may be less secure.'],
    ['constructor', 'Telegram'],
  ])('Leaves "%s", which speaks of Telegram as a service, as it is', (key, value) => {
    expect(applyBranding(key, value)).toBe(value);
  });
});

describe('Upstream strings', () => {
  const strings = readFallbackStrings();

  test('Are read from the fallback language file', () => {
    expect(strings.length).toBeGreaterThan(4000);
    expect(strings).toContainEqual(['UpdateTelegram', 'Update Telegram']);
  });

  // Fails when upstream adds a string in which the app calls itself Telegram: it has to be renamed
  // in `branding.ts`, or the patterns above have to learn that it is not about the app
  test('Name the app only where the client renames it', () => {
    const selfNamedKeys = strings.filter(([, value]) => getIsSelfNamed(value)).map(([key]) => key);
    const stillSelfNamedKeys = selfNamedKeys.filter((key) => (
      getIsSelfNamed(applyBranding(key, strings.find(([stringKey]) => stringKey === key)![1]))
    ));

    expect(selfNamedKeys.length).toBeGreaterThan(10);
    expect(stillSelfNamedKeys).toEqual([]);
  });
});

describe('Upstream code', () => {
  const SOURCE_FILE_RE = /\.tsx?$/;
  const SKIPPED_PATH_RE = /\.test\.tsx?$|^gorbushkin\/|^lib\/gramjs\/tl\/|^types\/language\.d\.ts$/;
  // The app's own name written as Telegram: the language string that is nothing but the name,
  // and the name as a literal
  const SELF_NAME_CODE_RE = /lang\('Telegram'\)|(['"])Telegram(?: Web)?\1/;
  // Where "Telegram" is the other party of a transfer, not the app. The first screen of the login
  // is renamed where its strings are resolved.
  const ALLOWED_FILES = [
    'assets/localization/initialStrings.ts',
    'components/modals/wallet/WalletTransactionItem.tsx',
    'components/modals/wallet/WalletTransactionScreen.tsx',
  ];

  // Fails when upstream titles one more dialog with its own name: such a place takes `PAGE_TITLE` instead
  test('Titles nothing with the name of Telegram', () => {
    const sourceDir = resolve(ROOT_DIR, 'src');
    const fileNames = (readdirSync(sourceDir, { recursive: true }) as string[])
      .map((fileName) => fileName.replaceAll('\\', '/'))
      .filter((fileName) => SOURCE_FILE_RE.test(fileName) && !SKIPPED_PATH_RE.test(fileName));
    const selfNamingFiles = fileNames.filter((fileName) => (
      SELF_NAME_CODE_RE.test(readFileSync(join(sourceDir, fileName), 'utf8'))
    ));

    expect(fileNames.length).toBeGreaterThan(1000);
    expect(selfNamingFiles.sort()).toEqual(ALLOWED_FILES);
  });
});
