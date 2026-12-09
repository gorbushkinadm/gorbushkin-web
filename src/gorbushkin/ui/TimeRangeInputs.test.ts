import {
  afterEach, describe, expect, test, vi,
} from 'vitest';

import type { TimeRangeFields } from './scheduleForm';

type Props = {
  from: string;
  to: string;
  isDisabled?: boolean;
};

const onChange = vi.fn<(patch: Partial<TimeRangeFields>) => void>();

// The inputs are drawn by the copy of the renderer they were built with, so every case loads all anew
async function render(props: Props) {
  vi.resetModules();

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');
  const { default: TimeRangeInputs } = await import('./TimeRangeInputs');

  const container = document.createElement('div');
  document.body.appendChild(container);

  const draw = (next: Props) => TeactDOM.render(createElement(TimeRangeInputs, { ...next, onChange }), container);
  draw(props);

  const getLists = () => Array.from(container.querySelectorAll('select'));
  await vi.waitFor(() => expect(getLists().length).toBe(4));

  return { container, draw, getLists };
}

function choose(list: HTMLSelectElement, value: string) {
  list.value = value;
  list.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = '';
  onChange.mockReset();
});

describe('Hours of the answers as the seller sees them', () => {
  test('The lists open on the time the schedule has, in 24 hours', async () => {
    const { getLists } = await render({ from: '09:05', to: '22:30' });

    expect(getLists().map((list) => list.value)).toEqual(['09', '05', '22', '30']);
    expect(getLists().map((list) => list.getAttribute('aria-label'))).toEqual([
      'с, часы', 'с, минуты', 'по, часы', 'по, минуты',
    ]);
    expect(getLists().map((list) => list.options.length)).toEqual([24, 60, 24, 60]);
    expect(getLists()[0].options[23].textContent).toBe('23');
  });

  test('The lists follow a schedule that has changed', async () => {
    const { draw, getLists } = await render({ from: '09:05', to: '22:30' });

    draw({ from: '10:15', to: '18:45' });

    await vi.waitFor(() => expect(getLists().map((list) => list.value)).toEqual(['10', '15', '18', '45']));
  });

  test('A time that is not there yet is shown as none, and is not taken for midnight', async () => {
    const { getLists } = await render({ from: '', to: '22:30' });

    expect(getLists().map((list) => list.selectedOptions[0].textContent)).toEqual(['--', '--', '22', '30']);

    // The first pick already gives a time: the list that was not touched counts as its first line
    choose(getLists()[0], '09');
    expect(onChange).toHaveBeenLastCalledWith({ from: '09:00' });
  });

  test('A change of one list tells the whole time of its side, and nothing of the other side', async () => {
    const { getLists } = await render({ from: '09:05', to: '22:30' });

    choose(getLists()[0], '11');
    expect(onChange).toHaveBeenLastCalledWith({ from: '11:05' });

    choose(getLists()[3], '00');
    expect(onChange).toHaveBeenLastCalledWith({ to: '22:00' });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('The lists of a day that is off cannot be changed', async () => {
    const { getLists } = await render({ from: '09:05', to: '22:30', isDisabled: true });

    expect(getLists().every((list) => list.disabled)).toBe(true);
    expect(getLists().map((list) => list.value)).toEqual(['09', '05', '22', '30']);
  });
});
