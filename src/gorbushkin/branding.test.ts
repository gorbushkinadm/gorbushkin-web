import { describe, expect, test } from 'vitest';

import { PAGE_TITLE } from '../config';
import { applyBranding } from './branding';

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
