import {
  afterEach, describe, expect, test, vi,
} from 'vitest';
import { signInUserWithPreferredMethod } from '../lib/gramjs/client/auth';
import type TelegramClient from '../lib/gramjs/client/TelegramClient';
import Api from '../lib/gramjs/tl/api';

import type { ApiUpdateAuthorizationState } from '../api/types';
import type { ActionReturnType, GlobalState } from '../global/types';

// Telegram names the length of a login code in its answer to the request for one. For years it was five
// digits, and the code screen of upstream held that number: it cut what was typed to five digits and sent
// them by itself. By December 2026 Telegram sends codes of six digits as well, and such a code could not be
// entered at all: Telegram got its first five digits and called the code wrong.
//
// Upstream has fixed this (`Auth: Support login codes of any length`), and that commit is taken here ahead
// of a merge. No line of the module is in it, so `upstream.test.ts` does not watch it. These tests do: they
// follow the length from the answer of Telegram to the input field, so that a merge that loses a part of the
// way fails here and not at the login of a seller.

const PHONE_NUMBER = '+70000000000';
const SIX_DIGITS = '123456';

const mocks = vi.hoisted(() => ({ sendApiUpdate: vi.fn() }));

vi.mock('../api/gramjs/updates/apiUpdateEmitter', async (importOriginal) => ({
  ...await importOriginal<object>(),
  sendApiUpdate: mocks.sendApiUpdate,
}));

function settle() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 30);
  });
}

afterEach(() => {
  document.body.innerHTML = '';
  mocks.sendApiUpdate.mockClear();
  vi.doUnmock('../components/common/TrackingMonkey');
  vi.doUnmock('../hooks/useHistoryBack');
  vi.doUnmock('../hooks/useLang');
});

describe('The library takes the length of the code from the answer of Telegram', () => {
  // Signs in by a code with a server that answers the requests for a code with `answers`, one after another
  async function signIn(answers: Api.auth.TypeSentCodeType[], forceSMS = false) {
    const requests: unknown[] = [];
    const client = {
      invoke: (request: unknown) => {
        requests.push(request);

        if (request instanceof Api.auth.SendCode || request instanceof Api.auth.ResendCode) {
          return Promise.resolve(new Api.auth.SentCode({ type: answers.shift()!, phoneCodeHash: 'hash' }));
        }

        if (request instanceof Api.auth.SignIn) return Promise.resolve({ user: { id: 1n } });

        return Promise.reject(new Error('A request the login by a code does not make'));
      },
    } as unknown as TelegramClient;
    const phoneCode = vi.fn((_isCodeViaApp?: boolean, _codeLength?: number) => Promise.resolve(SIX_DIGITS));
    const refuse = () => Promise.reject(new Error('The login by a code does not ask for this'));

    await signInUserWithPreferredMethod(client, { apiId: 1, apiHash: 'hash' }, {
      phoneNumber: PHONE_NUMBER,
      phoneCode,
      forceSMS,
      // After a failure the library asks for the code again, with no end to it. Here a failure ends the test
      onError: (err) => {
        throw err;
      },
      webAuthTokenFailed: () => {},
      onPasskeyOption: () => {},
      password: refuse,
      firstAndLastNames: refuse,
      qrCode: refuse,
    });

    return { phoneCode, requests };
  }

  test.each([
    ['six digits sent to the app', () => new Api.auth.SentCodeTypeApp({ length: 6 }), true, 6],
    ['five digits sent to the app', () => new Api.auth.SentCodeTypeApp({ length: 5 }), true, 5],
    ['six digits sent by SMS', () => new Api.auth.SentCodeTypeSms({ length: 6 }), false, 6],
    ['a call that has no length', () => new Api.auth.SentCodeTypeFlashCall({ pattern: '*' }), false, undefined],
  ])('%s', async (_name, buildType, isCodeViaApp, codeLength) => {
    const { phoneCode, requests } = await signIn([buildType()]);

    expect(phoneCode).toHaveBeenCalledTimes(1);
    expect(phoneCode).toHaveBeenCalledWith(isCodeViaApp, codeLength);

    // What was typed goes to Telegram whole
    const signInRequest = requests.at(-1);
    expect(signInRequest).toBeInstanceOf(Api.auth.SignIn);
    expect((signInRequest as Api.auth.SignIn).phoneCode).toBe(SIX_DIGITS);
  });

  test('A code sent again has the length of the second answer', async () => {
    const { phoneCode, requests } = await signIn([
      new Api.auth.SentCodeTypeApp({ length: 5 }),
      new Api.auth.SentCodeTypeSms({ length: 6 }),
    ], true);

    expect(requests[1]).toBeInstanceOf(Api.auth.ResendCode);
    expect(phoneCode).toHaveBeenCalledWith(false, 6);
  });
});

describe('The length reaches the state of the page', () => {
  async function takeUpdate(update: ApiUpdateAuthorizationState, auth: GlobalState['auth'] = {}) {
    vi.resetModules();

    const { getActions, getGlobal, setGlobal } = await import('../global');
    await import('../global/actions/apiUpdaters/initial');

    const global = { auth } as GlobalState;
    setGlobal(global);
    getActions().apiUpdate(update);
    // An action starts in a microtask
    await settle();

    return getGlobal().auth;
  }

  test('The request for the code tells the page the length, and the page keeps it', async () => {
    const { onRequestCode } = await import('../api/gramjs/methods/auth');

    void onRequestCode(true, 6);

    expect(mocks.sendApiUpdate).toHaveBeenCalledTimes(1);
    const update = mocks.sendApiUpdate.mock.calls[0][0] as ApiUpdateAuthorizationState;
    expect(update).toEqual({
      '@type': 'updateAuthorizationState',
      authorizationState: 'authorizationStateWaitCode',
      isCodeViaApp: true,
      codeLength: 6,
    });

    expect(await takeUpdate(update)).toMatchObject({
      state: 'authorizationStateWaitCode',
      isCodeViaApp: true,
      codeLength: 6,
    });
  });

  // The seller went back, gave another number, and the code for it has another length or none
  test('The length of an earlier code does not stay for the next one', async () => {
    const { onRequestCode } = await import('../api/gramjs/methods/auth');

    void onRequestCode(false);
    const update = mocks.sendApiUpdate.mock.calls[0][0] as ApiUpdateAuthorizationState;

    const auth = await takeUpdate(update, { state: 'authorizationStateWaitCode', isCodeViaApp: true, codeLength: 6 });
    expect(auth.codeLength).toBeUndefined();
    expect(auth.isCodeViaApp).toBe(false);
  });
});

describe('The code screen waits for as many digits as Telegram has named', () => {
  // Opens the screen as the app does after the request for a code. Gives the field and the codes the screen
  // has sent to Telegram
  async function openCodeScreen(auth: GlobalState['auth']) {
    vi.resetModules();
    // The animation needs a canvas and a worker, the history of the browser is not what is checked here,
    // and the strings come with the language pack
    vi.doMock('../components/common/TrackingMonkey', () => ({ default: () => undefined }));
    vi.doMock('../hooks/useHistoryBack', () => ({ default: () => {} }));
    vi.doMock('../hooks/useLang', () => ({
      default: () => Object.assign((key: string) => key, { withRegular: () => 'error' }),
    }));

    const { createElement } = await import('../lib/teact/teact');
    const { default: TeactDOM } = await import('../lib/teact/teact-dom');
    const { addActionHandler, setGlobal } = await import('../global');
    const { default: AuthCode } = await import('../components/auth/AuthCode');

    const sentCodes: string[] = [];
    addActionHandler('setAuthCode', (_global, _actions, { code }): ActionReturnType => {
      sentCodes.push(code);
    });
    const global = {
      auth: {
        state: 'authorizationStateWaitCode', phoneNumber: PHONE_NUMBER, isCodeViaApp: true, ...auth,
      },
    } as GlobalState;
    setGlobal(global);

    const container = document.createElement('div');
    document.body.appendChild(container);
    // Without JSX: the test files are compiled without the JSX settings of the app
    TeactDOM.render(createElement(AuthCode, {}), container);
    await settle();

    return { input: container.querySelector<HTMLInputElement>('#sign-in-code')!, sentCodes };
  }

  // Digit by digit, as on a phone: the screen is drawn again after each one
  async function type(input: HTMLInputElement, digits: string) {
    for (const digit of digits) {
      input.value += digit;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    }
  }

  test('Six digits: the fifth sends nothing, the sixth sends the whole code', async () => {
    const { input, sentCodes } = await openCodeScreen({ codeLength: 6 });

    await type(input, '12345');
    expect(input.value).toBe('12345');
    expect(sentCodes).toEqual([]);

    await type(input, '6');
    expect(input.value).toBe(SIX_DIGITS);
    expect(sentCodes).toEqual([SIX_DIGITS]);
  });

  test('A seventh digit is not taken, and the code is not sent once more', async () => {
    const { input, sentCodes } = await openCodeScreen({ codeLength: 6 });

    await type(input, '1234567');

    expect(input.value).toBe(SIX_DIGITS);
    expect(sentCodes).toEqual([SIX_DIGITS]);
  });

  test('A code pasted whole is sent whole', async () => {
    const { input, sentCodes } = await openCodeScreen({ codeLength: 6 });

    input.value = SIX_DIGITS;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();

    expect(sentCodes).toEqual([SIX_DIGITS]);
  });

  test('Five digits, when Telegram has named five', async () => {
    const { input, sentCodes } = await openCodeScreen({ codeLength: 5 });

    await type(input, SIX_DIGITS);

    expect(input.value).toBe('12345');
    expect(sentCodes).toEqual(['12345']);
  });

  test('Five digits, when Telegram has named no length', async () => {
    const { input, sentCodes } = await openCodeScreen({});

    await type(input, '1234');
    expect(sentCodes).toEqual([]);

    await type(input, '5');
    expect(sentCodes).toEqual(['12345']);
  });

  test('Letters and spaces of a copied message are not digits of the code', async () => {
    const { input, sentCodes } = await openCodeScreen({ codeLength: 6 });

    await type(input, '12 34a5');
    expect(input.value).toBe('12345');
    expect(sentCodes).toEqual([]);

    await type(input, '6');
    expect(sentCodes).toEqual([SIX_DIGITS]);
  });
});
