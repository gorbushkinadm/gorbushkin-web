import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { GbClientSettings, GbSettingsField } from '../types';

type ButtonProps = {
  children: string;
  color?: string;
  disabled?: boolean;
  nonInteractive?: boolean;
  onClick: () => void;
};

type RadioGroupProps = {
  options: { label: string; value: string }[];
  selected: string;
  onChange: (value: string) => void;
};

type CheckboxProps = {
  label: string;
  checked: boolean;
  onCheck: (isChecked: boolean) => void;
};

const TEXT = 'Всё в наличии, пишите';
const PRICES_LABEL = 'Рассылать по прайс-листу';
const TEXT_LABEL = 'Рассылать один текст всем';

const LIMIT_LABEL = 'Рассылать одному пользователю не чаще 1 раза в';

const DAY = { enabled: true, from: '09:00', to: '22:00' };
const SETTINGS: GbClientSettings = {
  autoreply_enabled: true,
  autoreply_mode: 'pricelist',
  autoreply_text: '',
  ingest_enabled: false,
  folder_enabled: true,
  timezone: 'Europe/Moscow',
  schedule: {
    mode: 'days',
    week: { from: '09:00', to: '22:00' },
    days: {
      mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY,
    },
  },
};

// One text, on a server that keeps the limit of how often one buyer gets it: no limit set
const LIMITED: GbClientSettings = {
  ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT, autoreply_text_repeat_hours: 0,
};

// What the server keeps, as the form reads it back after a save
let keptSettings: GbClientSettings | undefined;
// How the save ends: with nothing, or with what went wrong in the seller's words
let saveOutcome: Promise<string | undefined>;

const onSave = vi.fn<(settings: GbClientSettings, fields: GbSettingsField[]) => Promise<string | undefined>>();
// What the section names as changed by its save: the rest is the server's to keep as it has it
const MODE_FIELDS = ['autoreply_mode', 'autoreply_text', 'autoreply_text_repeat_hours'];

// The section is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render(settings = SETTINGS) {
  vi.resetModules();
  keptSettings = settings;
  saveOutcome = Promise.resolve(undefined);

  vi.doMock('../serverState', () => ({ getServerSettings: () => keptSettings }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The controls of the app bring half of the app with them; plain ones tell the same. Without JSX: the
  // test files are compiled without the JSX settings of the app.
  vi.doMock('../../components/ui/Button', () => ({
    default: ({
      children, color, disabled, nonInteractive, onClick,
    }: ButtonProps) => createElement('button', {
      type: 'button',
      disabled,
      'data-color': color,
      'data-message': nonInteractive ? 'yes' : 'no',
      onClick,
    }, children),
  }));
  vi.doMock('../../components/ui/RadioGroup', () => ({
    default: ({ options, selected, onChange }: RadioGroupProps) => createElement(
      'div',
      {},
      ...options.map(({ label, value }) => createElement('label', {}, createElement('input', {
        type: 'radio',
        name: 'mode',
        value,
        checked: value === selected,
        onChange: () => onChange(value),
      }), label)),
    ),
  }));

  vi.doMock('../../components/ui/Checkbox', () => ({
    default: ({ label, checked, onCheck }: CheckboxProps) => createElement('label', {}, createElement('input', {
      type: 'checkbox',
      checked,
      onChange: (e: { currentTarget: HTMLInputElement }) => onCheck(e.currentTarget.checked),
    }), label),
  }));
  // The list of those the text has gone to asks the server by itself, and has a test of its own
  vi.doMock('./OneTextRecipients', () => ({
    default: () => createElement('div', { className: 'recipients' }),
  }));

  const { default: AnswerModeSection } = await import('./AnswerModeSection');

  const container = document.createElement('div');
  document.body.appendChild(container);

  const draw = (next: GbClientSettings, isSaving = false) => {
    TeactDOM.render(createElement(AnswerModeSection, { settings: next, isSaving, onSave }), container);
  };

  // The window reads the settings again before it tells the section how the save ended
  onSave.mockImplementation(async (next) => {
    const error = await saveOutcome;
    if (!error) {
      keptSettings = next;
      draw(next);
    }

    return error;
  });

  draw(settings);

  const getButton = () => container.querySelector('button')!;
  const getArea = () => container.querySelector('textarea');
  const getModes = () => Array.from(container.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
  const getLimit = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const getPeriods = () => container.querySelector('select');
  await vi.waitFor(() => expect(getModes().length).toBe(2));

  return {
    container, draw, getButton, getArea, getModes, getLimit, getPeriods,
  };
}

function choose(list: HTMLSelectElement, value: string) {
  list.value = value;
  list.dispatchEvent(new Event('change', { bubbles: true }));
}

// A click is what a seller does to it, and brings the events of a choice with it
function pick(input: HTMLInputElement) {
  input.click();
}

function type(area: HTMLTextAreaElement, text: string) {
  area.value = text;
  area.dispatchEvent(new Event('input', { bubbles: true }));
  area.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = '';
  onSave.mockReset();
  vi.resetModules();
});

describe('What an answer is made of, in the settings', () => {
  test('Offers the prices or one text, and opens on what is kept', async () => {
    const { container, getButton, getArea, getModes } = await render();

    expect(container.textContent).toContain('Что отправлять');
    expect(container.textContent).toContain(PRICES_LABEL);
    expect(container.textContent).toContain(TEXT_LABEL);
    expect(getModes().map((input) => input.checked)).toEqual([true, false]);
    // Nothing to type a text into while the answers are the prices
    expect(getArea()).toBeNull();
    expect(getButton().textContent).toBe('Сохранить');
    expect(getButton().disabled).toBe(true);
  });

  test('Asks for the text before one text can be saved, and tells whom it goes to', async () => {
    const { container, getButton, getArea, getModes } = await render();

    pick(getModes()[1]);

    await vi.waitFor(() => expect(getArea()).not.toBeNull());
    expect(container.textContent).toContain('Этот текст уйдёт автору каждого сообщения, о котором вам сообщит бот');
    // Chosen and not typed yet: not an error, and not something to save
    expect(getButton().disabled).toBe(true);
    expect(container.textContent).not.toContain('Текст длиннее');
    expect(onSave).not.toHaveBeenCalled();
  });

  test('Saves one text with everything else the seller keeps, and says that it saved', async () => {
    const { getButton, getArea, getModes } = await render();

    pick(getModes()[1]);
    await vi.waitFor(() => expect(getArea()).not.toBeNull());
    type(getArea()!, `  ${TEXT} `);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранено'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT }, MODE_FIELDS);
    expect(getButton().dataset).toMatchObject({ color: 'green', message: 'yes' });
    // The text is shown as the server has kept it
    expect(getArea()!.value).toBe(TEXT);
  });

  test('Offers to save again as soon as the text is touched', async () => {
    const { getButton, getArea } = await render({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });

    type(getArea()!, `${TEXT}!`);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();
    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранено'));

    type(getArea()!, `${TEXT}?`);

    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранить'));
    expect(getButton().dataset).toMatchObject({ color: 'primary', message: 'no' });
    expect(getButton().disabled).toBe(false);
  });

  test('Goes back to the prices and keeps the text for the next time', async () => {
    const kept = { ...SETTINGS, autoreply_mode: 'text' as const, autoreply_text: TEXT };
    const { getButton, getArea, getModes } = await render(kept);

    expect(getModes().map((input) => input.checked)).toEqual([false, true]);
    expect(getArea()!.value).toBe(TEXT);

    pick(getModes()[0]);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith({
      ...SETTINGS, autoreply_mode: 'pricelist', autoreply_text: TEXT,
    }, MODE_FIELDS));
    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранено'));
    expect(getArea()).toBeNull();
  });

  test('Refuses a text Telegram would not send as one message', async () => {
    const { container, getButton, getArea, getModes } = await render();

    pick(getModes()[1]);
    await vi.waitFor(() => expect(getArea()).not.toBeNull());
    type(getArea()!, 'я'.repeat(4097));

    await vi.waitFor(() => expect(container.textContent).toContain('Текст длиннее 4096 знаков'));
    expect(getButton().disabled).toBe(true);
  });

  test('Tells what went wrong with a save, and stays ready to save', async () => {
    const { container, getButton, getArea, getModes } = await render();
    saveOutcome = Promise.resolve('Не удалось сохранить: нет связи с сервером');

    pick(getModes()[1]);
    await vi.waitFor(() => expect(getArea()).not.toBeNull());
    type(getArea()!, TEXT);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось сохранить: нет связи с сервером'));
    expect(getButton().textContent).toBe('Сохранить');
    expect(getButton().disabled).toBe(false);
    // What the seller typed is still there to send again
    expect(getArea()!.value).toBe(TEXT);
  });

  test('Waits while something else of the window is being saved', async () => {
    const { draw, getButton, getArea } = await render({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });

    type(getArea()!, `${TEXT}!`);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    draw({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT }, true);

    await vi.waitFor(() => expect(getButton().disabled).toBe(true));
  });

  test('Follows what another device has saved while the seller has touched nothing', async () => {
    const { draw, getArea, getModes } = await render();

    draw({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });

    await vi.waitFor(() => expect(getArea()?.value).toBe(TEXT));
    expect(getModes().map((input) => input.checked)).toEqual([false, true]);
  });
});

describe('How often one buyer gets the one text, in the settings', () => {
  test('Is not offered by a server that keeps no such limit', async () => {
    const {
      container, getArea, getLimit, getPeriods,
    } = await render({ ...SETTINGS, autoreply_mode: 'text', autoreply_text: TEXT });

    expect(getArea()).not.toBeNull();
    expect(getLimit()).toBeNull();
    expect(getPeriods()).toBeNull();
    expect(container.querySelector('.recipients')).toBeNull();
  });

  test('Belongs to the one text: the prices have no such limit and no such list', async () => {
    const {
      container, getModes, getLimit, getPeriods,
    } = await render({ ...LIMITED, autoreply_mode: 'pricelist' });

    expect(getLimit()).toBeNull();
    expect(container.querySelector('.recipients')).toBeNull();

    pick(getModes()[1]);

    await vi.waitFor(() => expect(getLimit()).not.toBeNull());
    expect(container.textContent).toContain(LIMIT_LABEL);
    expect(getPeriods()).not.toBeNull();
    expect(container.querySelector('.recipients')).not.toBeNull();
  });

  test('Opens without the tick, on once a day, for a seller who has set no limit', async () => {
    const { getButton, getLimit, getPeriods } = await render(LIMITED);

    expect(getLimit()!.checked).toBe(false);
    // The period waits for the tick
    expect(getPeriods()!.disabled).toBe(true);
    expect(getPeriods()!.selectedOptions[0].textContent).toBe('сутки');
    expect(Array.from(getPeriods()!.options).map((option) => option.textContent)).toEqual([
      'час', '3 часа', '6 часов', '12 часов', 'сутки', '3 дня', 'неделю', '2 недели', '30 дней', '90 дней', 'год',
    ]);
    expect(getButton().disabled).toBe(true);
  });

  test('Saves once a day for a seller who only puts the tick, with the same button as the text', async () => {
    const { getButton, getLimit, getPeriods } = await render(LIMITED);

    pick(getLimit()!);
    await vi.waitFor(() => expect(getPeriods()!.disabled).toBe(false));
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранено'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ...LIMITED, autoreply_text_repeat_hours: 24 }, MODE_FIELDS);
    expect(getLimit()!.checked).toBe(true);
  });

  test('Saves the period the seller has picked', async () => {
    const { getButton, getLimit, getPeriods } = await render({ ...LIMITED, autoreply_text_repeat_hours: 72 });

    choose(getPeriods()!, '168');
    // Another period is a change to save
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(getButton().textContent).toBe('Сохранено'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ...LIMITED, autoreply_text_repeat_hours: 168 }, MODE_FIELDS);
    expect(getLimit()!.checked).toBe(true);
    expect(getPeriods()!.selectedOptions[0].textContent).toBe('неделю');
  });

  test('Opens on the limit that is kept, and saves none once the tick is taken off', async () => {
    const { getButton, getLimit, getPeriods } = await render({ ...LIMITED, autoreply_text_repeat_hours: 72 });

    expect(getLimit()!.checked).toBe(true);
    expect(getPeriods()!.disabled).toBe(false);
    expect(getPeriods()!.selectedOptions[0].textContent).toBe('3 дня');
    expect(getButton().disabled).toBe(true);

    pick(getLimit()!);
    await vi.waitFor(() => expect(getButton().disabled).toBe(false));
    getButton().click();

    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith(
      { ...LIMITED, autoreply_text_repeat_hours: 0 }, MODE_FIELDS,
    ));
  });

  test('Shows a kept limit that is none of its periods as it is, in hours', async () => {
    const { getPeriods } = await render({ ...LIMITED, autoreply_text_repeat_hours: 5 });

    expect(getPeriods()!.selectedOptions[0].textContent).toBe('5 ч');
    expect(getPeriods()!.options.length).toBe(12);
  });
});
