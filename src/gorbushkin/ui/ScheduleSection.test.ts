import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings, GbSettingsField } from '../types';

type ButtonProps = {
  children: string;
  color?: string;
  iconName?: string;
  disabled?: boolean;
  nonInteractive?: boolean;
  onClick: () => void;
};

const SAVE_LABEL = 'Сохранить расписание';
const SAVED_LABEL = 'Расписание сохранено';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  ingest_enabled: false,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'week',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};

// A quarter to two in the afternoon in Moscow, by the clock of the server
const SERVER_NOW = Date.UTC(2026, 11, 18, 10, 45);
const HOUR_MS = 60 * 60 * 1000;

// What the server keeps, as the form reads it back after a save
let keptSettings: GbClientSettings | undefined;
// How far the clock of the device is ahead of the server's
let clockLead = 0;
// How the save ends: with nothing, or with what went wrong in the seller's words
let saveOutcome: Promise<string | undefined>;

const onSave = vi.fn<(settings: GbClientSettings, fields: GbSettingsField[]) => Promise<string | undefined>>();

// The form is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(shownSettings = SETTINGS) {
  vi.resetModules();
  keptSettings = shownSettings;
  saveOutcome = Promise.resolve(undefined);

  vi.doMock('../serverState', () => ({ getServerSettings: () => keptSettings }));
  vi.doMock('../clock', () => ({ getServerNow: () => SERVER_NOW, getDeviceClockLead: () => clockLead }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The button of the app brings half of the app with it; a plain one tells the same, and how it looks
  // is told by what it was asked for. Without JSX: the test files are compiled without the JSX settings
  // of the app.
  vi.doMock('../../components/ui/Button', () => ({
    default: ({
      children, color, iconName, disabled, nonInteractive, onClick,
    }: ButtonProps) => createElement('button', {
      type: 'button',
      disabled,
      'data-color': color,
      'data-icon': iconName,
      'data-message': nonInteractive ? 'yes' : 'no',
      onClick,
    }, children),
  }));
  vi.doMock('../../components/ui/RadioGroup', () => ({ default: () => createElement('div', {}) }));
  vi.doMock('./ScheduleDayRow', () => ({ default: () => createElement('div', {}) }));

  const { default: ScheduleSection } = await import('./ScheduleSection');

  const container = document.createElement('div');
  document.body.appendChild(container);

  const draw = (settings: GbClientSettings) => {
    TeactDOM.render(createElement(ScheduleSection, { settings, isSaving: false, onSave }), container);
  };

  // The window reads the settings again before it tells the form how the save ended
  onSave.mockImplementation(async (settings) => {
    const error = await saveOutcome;
    if (!error) {
      keptSettings = settings;
      draw(settings);
    }

    return error;
  });

  draw(shownSettings);

  const getButton = () => container.querySelector('button')!;
  const getLists = () => Array.from(container.querySelectorAll('select'));
  await vi.waitFor(() => expect(getLists().length).toBe(4));

  return { container, getButton, getLists };
}

function choose(list: HTMLSelectElement, value: string) {
  list.value = value;
  list.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = '';
  onSave.mockReset();
  clockLead = 0;
  vi.resetModules();
});

describe('Saving the hours of the answers', () => {
  test('Has nothing to save, and says nothing, until the hours are changed', async () => {
    const { getButton } = await render();

    expect(getButton().textContent).toBe(SAVE_LABEL);
    expect(getButton().disabled).toBe(true);
    expect(getButton().dataset.message).toBe('no');
  });

  test('Says that the schedule is saved once the server has kept it', async () => {
    let finish: ((error?: string) => void) | undefined;
    const { getButton, getLists } = await render();
    saveOutcome = new Promise((resolve) => {
      finish = resolve;
    });

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].schedule.week).toEqual({ from: '10:00', to: '22:00' });
    // The hours are what the seller has changed. The switch of the answers goes as the page remembers
    // it, and the server keeps its own: it may have been turned off elsewhere since the page read it.
    expect(onSave.mock.calls[0][1]).toEqual(['schedule', 'timezone']);
    // Nothing is promised while the server has not answered
    expect(getButton().textContent).toBe(SAVE_LABEL);

    finish!();

    await vi.waitFor(() => expect(getButton().textContent).toBe(SAVED_LABEL));
    // A message that is read, not a button that went grey
    expect(getButton().dataset).toMatchObject({ color: 'green', icon: 'check', message: 'yes' });
    expect(getButton().disabled).toBe(false);
  });

  test('Offers to save again as soon as the hours are touched', async () => {
    const { getButton, getLists } = await render();

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();
    await vi.waitFor(() => expect(getButton().textContent).toBe(SAVED_LABEL));

    choose(getLists()[2], '23');

    await vi.waitFor(() => expect(getButton().textContent).toBe(SAVE_LABEL));
    expect(getButton().dataset).toMatchObject({ color: 'primary', message: 'no' });
    expect(getButton().dataset.icon).toBeUndefined();
    expect(getButton().disabled).toBe(false);
  });

  test('Does not say so about hours that were put back by hand', async () => {
    const { getButton, getLists } = await render();

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();
    await vi.waitFor(() => expect(getButton().textContent).toBe(SAVED_LABEL));

    choose(getLists()[0], '11');
    await vi.waitFor(() => expect(getButton().textContent).toBe(SAVE_LABEL));
    choose(getLists()[0], '10');

    // The same hours as the kept ones: nothing to save, and nothing was saved by this
    await vi.waitFor(() => expect(getButton().disabled).toBe(true));
    expect(getButton().textContent).toBe(SAVE_LABEL);
  });

  test('Stays a button that saves while the window holds other hours than the form shows', async () => {
    const { getButton, getLists } = await render();
    // The server has kept the hours, and the window was not told
    onSave.mockImplementation((settings) => {
      keptSettings = { ...settings, schedule: { ...settings.schedule, week: { from: '10:00', to: '21:00' } } };

      return Promise.resolve(undefined);
    });

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(getLists()[2].value).toBe('21'));
    expect(getButton().textContent).toBe(SAVE_LABEL);
    expect(getButton().dataset.message).toBe('no');
    expect(getButton().disabled).toBe(false);
  });

  test('Tells what went wrong instead, and stays ready to save', async () => {
    const { container, getButton, getLists } = await render();
    saveOutcome = Promise.resolve('Не удалось сохранить: нет связи с сервером');

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: нет связи с сервером'));
    expect(getButton().textContent).toBe(SAVE_LABEL);
    expect(getButton().dataset.message).toBe('no');
    expect(getButton().disabled).toBe(false);
  });
});

describe('Clock the hours of the answers are read by', () => {
  test('Is the clock of Moscow, and the window says so and what time it is there', async () => {
    const { container } = await render();

    expect(container.textContent).toContain('Расписание считается по московскому времени. Сейчас в Москве 13:45.');
  });

  test('Is not the seller\'s to pick: the window names no zone and offers none', async () => {
    // Settings kept by a server that still let the seller pick a zone
    const { container } = await render({ ...SETTINGS, timezone: 'Asia/Vladivostok' });

    expect(container.textContent).toContain('Сейчас в Москве 13:45.');
    expect(container.textContent).not.toContain('Часовой пояс');
    expect(container.textContent).not.toContain('Vladivostok');
    expect(container.textContent).not.toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
    // The one button of the window saves the hours
    expect(container.querySelectorAll('button').length).toBe(1);
  });

  test('Saves the hours under the zone of Moscow', async () => {
    const { getButton, getLists } = await render({ ...SETTINGS, timezone: 'Asia/Vladivostok' });

    choose(getLists()[0], '10');
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0].timezone).toBe('Europe/Moscow');
    expect(onSave.mock.calls[0][0].schedule.week.from).toBe('10:00');
  });

  test('Is told apart from the clock of a device that is hours off', async () => {
    clockLead = 10 * HOUR_MS;
    const { container } = await render();

    expect(container.textContent).toContain('Часы этого устройства спешат на 10 ч.');
    expect(container.textContent).toContain('Расписание считается по точному времени');
  });

  test('Is not spoken of while the device shows the same time', async () => {
    clockLead = 900;
    const { container } = await render();

    expect(container.textContent).not.toContain('Часы этого устройства');
  });
});
