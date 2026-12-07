import { describe, expect, test } from 'vitest';

import { extractLaunchData } from './launchData';

// The string as the server checks it: escapes of its own inside, a plus in the signature
const LAUNCH_DATA = 'query_id=AAHdF6IQAAAAAN0XohDhrOrc'
  + '&user=%7B%22id%22%3A4001%2C%22first_name%22%3A%22%D0%98%D0%B2%D0%B0%D0%BD%20%26%20Co%22%7D'
  + '&auth_date=1796630400&signature=ab%2Bcd_ef-gh&hash=6f2a639cd022857bd322b51c8d536b17';

function buildUrl(fragment: string) {
  return `https://gorbushkinbot.ru/${fragment}`;
}

describe('Launch data of the Mini App', () => {
  test('Is taken out of the fragment exactly as it was signed', () => {
    const url = buildUrl(
      `#tgWebAppData=${encodeURIComponent(LAUNCH_DATA)}&tgWebAppVersion=9.1&tgWebAppPlatform=weba`,
    );

    expect(extractLaunchData(url)).toBe(LAUNCH_DATA);
  });

  test('Is found wherever it stands in the fragment', () => {
    const url = buildUrl(`#tgWebAppVersion=9.1&tgWebAppData=${encodeURIComponent(LAUNCH_DATA)}`);

    expect(extractLaunchData(url)).toBe(LAUNCH_DATA);
  });

  test('Keeps a plus a plus', () => {
    expect(extractLaunchData(buildUrl('#tgWebAppData=a%3Db+c'))).toBe('a=b+c');
  });

  test.each([
    ['an address without a fragment', buildUrl('')],
    ['a fragment without the data', buildUrl('#tgWebAppVersion=9.1')],
    ['empty data', buildUrl('#tgWebAppData=&tgWebAppVersion=9.1')],
    ['a name that only starts the same', buildUrl('#tgWebAppDataExtra=a%3Db')],
    ['the data in the query, where a page of the bot could have put it', buildUrl('?tgWebAppData=a%3Db')],
    ['a broken escape', buildUrl('#tgWebAppData=%E0%A4%A')],
    ['what is not an address', 'tgWebAppData=a%3Db'],
    ['nothing', ''],
  ])('Is not found in %s', (_, url) => {
    expect(extractLaunchData(url)).toBeUndefined();
  });
});
