import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';

type ButtonProps = {
  children: string;
  disabled?: boolean;
  onClick: () => void;
};

type DialogProps = {
  isOpen: boolean;
  title: string;
  text: string;
  confirmLabel?: string;
  isDestructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

const CLEAR_LABEL = 'Очистить список получателей';

const mocks = {
  fetchRecipientCount: vi.fn<() => Promise<number>>(),
  clearRecipients: vi.fn<() => Promise<void>>(),
};

// The list is drawn by the copy of the renderer it was built with, so every case loads all anew
async function render() {
  vi.resetModules();

  vi.doMock('../backend', () => ({
    fetchRecipientCount: mocks.fetchRecipientCount,
    clearRecipients: mocks.clearRecipients,
  }));
  vi.doMock('../log', () => ({ logGb: () => {} }));

  const { createElement } = await import('../../lib/teact/teact');
  const { default: TeactDOM } = await import('../../lib/teact/teact-dom');

  // The controls of the app bring half of the app with them; plain ones tell the same. Without JSX: the
  // test files are compiled without the JSX settings of the app.
  vi.doMock('../../components/ui/Button', () => ({
    default: ({ children, disabled, onClick }: ButtonProps) => (
      createElement('button', { type: 'button', className: 'clear', disabled, onClick }, children)
    ),
  }));
  vi.doMock('./ConsentDialog', () => ({
    default: ({
      isOpen, title, text, confirmLabel, isDestructive, onConfirm, onClose,
    }: DialogProps) => (isOpen ? createElement(
      'div',
      { className: 'question', 'data-destructive': isDestructive ? 'yes' : 'no' },
      createElement('h3', {}, title),
      createElement('p', {}, text),
      createElement('button', { type: 'button', className: 'agree', onClick: onConfirm }, confirmLabel),
      createElement('button', { type: 'button', className: 'cancel', onClick: onClose }, 'Отмена'),
    ) : undefined),
  }));

  const { default: OneTextRecipients } = await import('./OneTextRecipients');

  const container = document.createElement('div');
  document.body.appendChild(container);
  TeactDOM.render(createElement(OneTextRecipients, {}), container);

  const getButton = () => container.querySelector<HTMLButtonElement>('.clear');
  const getQuestion = () => container.querySelector<HTMLElement>('.question');

  return { container, getButton, getQuestion };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.fetchRecipientCount.mockResolvedValue(12);
  mocks.clearRecipients.mockResolvedValue(undefined);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('List of those the one text has gone to', () => {
  test('Tells how long it is, and offers to empty it', async () => {
    const { container, getButton, getQuestion } = await render();

    await vi.waitFor(() => expect(container.textContent).toContain('Получателей в списке: 12.'));
    expect(getButton()!.textContent).toBe(CLEAR_LABEL);
    expect(getButton()!.disabled).toBe(false);
    // Nothing is asked and nothing is emptied until the seller presses the button
    expect(getQuestion()).toBeNull();
    expect(mocks.clearRecipients).not.toHaveBeenCalled();
  });

  test('Has nothing to empty while nobody is on it', async () => {
    mocks.fetchRecipientCount.mockResolvedValue(0);
    const { container, getButton } = await render();

    await vi.waitFor(() => expect(container.textContent).toContain('Список получателей пуст.'));
    expect(getButton()!.disabled).toBe(true);
  });

  test('Shows nothing for a server that keeps no such list', async () => {
    mocks.fetchRecipientCount.mockRejectedValue(new Error('Not Found'));
    const { container, getButton } = await render();

    await vi.waitFor(() => expect(mocks.fetchRecipientCount).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(container.textContent).toBe('');
    expect(getButton()).toBeNull();
  });

  test('Asks before it empties the list, and leaves it alone when the seller thinks better of it', async () => {
    const { container, getButton, getQuestion } = await render();
    await vi.waitFor(() => expect(getButton()).not.toBeNull());

    getButton()!.click();

    await vi.waitFor(() => expect(getQuestion()).not.toBeNull());
    expect(getQuestion()!.textContent).toContain('Очистить список получателей?');
    expect(getQuestion()!.textContent).toContain('Все, кому текст уже уходил, получат его снова');
    expect(getQuestion()!.querySelector('.agree')!.textContent).toBe('Очистить');
    expect(getQuestion()!.dataset.destructive).toBe('yes');
    expect(mocks.clearRecipients).not.toHaveBeenCalled();

    getQuestion()!.querySelector<HTMLButtonElement>('.cancel')!.click();

    await vi.waitFor(() => expect(getQuestion()).toBeNull());
    expect(mocks.clearRecipients).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Получателей в списке: 12.');
  });

  test('Empties the list once the seller agrees, and says so', async () => {
    const { container, getButton, getQuestion } = await render();
    await vi.waitFor(() => expect(getButton()).not.toBeNull());

    getButton()!.click();
    await vi.waitFor(() => expect(getQuestion()).not.toBeNull());
    getQuestion()!.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Список очищен.'));
    expect(mocks.clearRecipients).toHaveBeenCalledTimes(1);
    expect(getQuestion()).toBeNull();
    expect(container.textContent).not.toContain('Получателей в списке');
    // Nothing is left to empty
    expect(getButton()!.disabled).toBe(true);
  });

  test('Tells when the server has not emptied it, and stays ready to try again', async () => {
    mocks.clearRecipients.mockRejectedValueOnce(new Error('Failed to fetch'));
    const { container, getButton, getQuestion } = await render();
    await vi.waitFor(() => expect(getButton()).not.toBeNull());

    getButton()!.click();
    await vi.waitFor(() => expect(getQuestion()).not.toBeNull());
    getQuestion()!.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Не удалось очистить список. Попробуйте ещё раз.'));
    // The list is as long as it was
    expect(container.textContent).toContain('Получателей в списке: 12.');
    expect(container.textContent).not.toContain('Список очищен.');
    await vi.waitFor(() => expect(getButton()!.disabled).toBe(false));

    getButton()!.click();
    await vi.waitFor(() => expect(getQuestion()).not.toBeNull());
    getQuestion()!.querySelector<HTMLButtonElement>('.agree')!.click();

    await vi.waitFor(() => expect(container.textContent).toContain('Список очищен.'));
    expect(container.textContent).not.toContain('Не удалось очистить');
    expect(mocks.clearRecipients).toHaveBeenCalledTimes(2);
  });
});
