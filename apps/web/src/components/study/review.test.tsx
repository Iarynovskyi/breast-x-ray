import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';

import type { ReviewState } from '../../api/types';
import { StudyPage } from '../../pages/StudyPage';
import { detail, review } from '../../test/fixtures';
import { calls, mockFetch, renderUi } from '../../test/render';
import { mergeVerdicts, NO_EDITS, settle } from './useReview';

/**
 * Гонка SSE і автозбереження (фаза 4, розд. 0.1): дані з сервера (подія SSE -> перезапит картки, відповідь на
 * збереження) не мають перезаписувати ще не збережені оцінки ✓ / ✗ і текст висновку.
 */

const v = (classId: number, verdict: 'agree' | 'disagree', comment: string | null = null) => ({
  classId,
  className: `c${classId}`,
  verdict,
  comment,
});

describe('злиття локальних правок і даних сервера', () => {
  it('правки мають пріоритет; поля без правок — з сервера', () => {
    const server = review({ verdicts: [v(1, 'agree'), v(2, 'disagree', 'x')] });
    const edits = {
      verdicts: new Map([
        [2, { value: null, v: 1 }],
        [3, { value: { verdict: 'agree' as const, comment: '' }, v: 2 }],
      ]),
      conclusion: null,
    };
    expect([...mergeVerdicts(server, edits).entries()]).toEqual([
      [1, { verdict: 'agree', comment: '' }],
      [3, { verdict: 'agree', comment: '' }],
    ]);
  });

  it('після збереження знімаються лише надіслані правки', () => {
    const edits = {
      verdicts: new Map([
        [1, { value: { verdict: 'agree' as const, comment: '' }, v: 1 }],
        [2, { value: { verdict: 'disagree' as const, comment: '' }, v: 3 }],
      ]),
      conclusion: { value: 'текст', v: 2 },
    };
    const rest = settle(edits, 2);
    expect([...rest.verdicts.keys()]).toEqual([2]);
    expect(rest.conclusion).toBeNull();
    expect(settle(NO_EDITS, 5)).toEqual(NO_EDITS);
  });
});

describe('картка: SSE посеред редагування', () => {
  // реальне автозбереження (1 с) і друге збереження: під навантаженням CPU стандартних 5 с може не вистачити
  vi.setConfig({ testTimeout: 20_000 });
  function setup(opts: { putDelay?: () => Promise<void> } = {}) {
    const d = detail();
    let srv: ReviewState = { ...d.review!, verdicts: [] };
    const puts: unknown[] = [];
    const fn = mockFetch({
      // кожен GET — новий об'єкт (як після перезапиту з SSE)
      [`/api/studies/${d.id}`]: () => ({ status: 200, body: { ...d, review: { ...srv } } }),
      [`POST /api/studies/${d.id}/lock`]: () => ({ status: 200, body: { ...srv } }),
      [`DELETE /api/studies/${d.id}/lock`]: () => ({ status: 204 }),
      [`PUT /api/studies/${d.id}/review`]: async (body: unknown) => {
        puts.push(body);
        await opts.putDelay?.();
        const b = body as {
          verdicts: { classId: number; verdict: 'agree' | 'disagree'; comment: string | null }[];
          conclusion?: string;
        };
        srv = {
          ...srv,
          verdicts: b.verdicts.map((x) => v(x.classId, x.verdict, x.comment)),
          conclusion: b.conclusion ?? srv.conclusion,
        };
        return { status: 200, body: { ...srv } };
      },
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderUi(
      <Routes>
        <Route path="/studies/:id" element={<StudyPage />} />
      </Routes>,
      { route: `/studies/${d.id}`, client: qc },
    );
    const sse = () => act(() => qc.invalidateQueries({ queryKey: ['study', d.id] }));
    const setServer = (r: Partial<ReviewState>) => {
      srv = { ...srv, ...r };
    };
    return { d, fn, qc, puts, sse, setServer };
  }

  const pressed = (i: number, label = 'Згоден') =>
    screen.getAllByRole('button', { name: new RegExp(`^${label}:`) })[i].getAttribute('aria-pressed');

  it('оцінка і текст висновку переживають перезапит картки до автозбереження', async () => {
    const user = userEvent.setup();
    const t = setup();
    await screen.findAllByRole('button', { name: /^Згоден:/ });
    await user.click(screen.getAllByRole('button', { name: /^Згоден:/ })[0]);
    await user.click(screen.getAllByRole('button', { name: /^Не згоден:/ })[1]);
    const text = screen.getByLabelText('Висновок лікаря');
    await user.clear(text);
    await user.type(text, 'Мій висновок');
    // інший лікар відкрив картку -> SSE -> перезапит: на сервері ще немає ні оцінок, ні тексту
    await t.sse();
    await waitFor(() =>
      expect(calls(t.fn, 'GET', `/api/studies/${t.d.id}`).length).toBeGreaterThanOrEqual(2),
    );
    expect(pressed(0)).toBe('true');
    expect(pressed(1, 'Не згоден')).toBe('true');
    expect(text).toHaveValue('Мій висновок');
    // автозбереження відправляє саме локальні правки
    await waitFor(() => expect(t.puts).toHaveLength(1), { timeout: 8000 });
    expect(t.puts[0]).toMatchObject({
      verdicts: expect.arrayContaining([
        expect.objectContaining({ verdict: 'agree' }),
        expect.objectContaining({ verdict: 'disagree' }),
      ]),
      conclusion: 'Мій висновок',
    });
  });

  it('клік під час збереження не губиться, коли приходить відповідь сервера', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    const t = setup({
      putDelay: () => {
        if (!first) return Promise.resolve();
        first = false;
        return gate;
      },
    });
    await screen.findAllByRole('button', { name: /^Згоден:/ });
    await user.click(screen.getAllByRole('button', { name: /^Згоден:/ })[0]);
    // перше збереження «в дорозі»
    await waitFor(() => expect(t.puts).toHaveLength(1), { timeout: 8000 });
    await user.click(screen.getAllByRole('button', { name: /^Не згоден:/ })[1]);
    // відповідь на перше збереження (без «не згоден») + подія SSE
    await act(async () => release());
    await t.sse();
    expect(pressed(0)).toBe('true');
    expect(pressed(1, 'Не згоден')).toBe('true');
    // друге збереження доносить і новішу правку
    await waitFor(() => expect(t.puts).toHaveLength(2), { timeout: 8000 });
    expect((t.puts[1] as { verdicts: unknown[] }).verdicts).toHaveLength(2);
    await waitFor(() => expect(screen.getByTestId('save-state')).toHaveTextContent(/Чернетку збережено/));
  });

  it('поля, яких лікар не торкався, оновлюються з сервера', async () => {
    const user = userEvent.setup();
    const t = setup();
    await screen.findAllByRole('button', { name: /^Згоден:/ });
    await user.click(screen.getAllByRole('button', { name: /^Згоден:/ })[0]);
    // на сервері з'явилась оцінка іншого стану (напр. після «Взяти на себе» іншим лікарем)
    const first = screen.getAllByRole('button', { name: /^Згоден:/ })[0].getAttribute('aria-label')!;
    const second = screen.getAllByRole('button', { name: /^Не згоден:/ })[1].getAttribute('aria-label')!;
    const other = t.d.analysis!.predictions.find((p) => `Не згоден: ${p.name_uk}` === second)!.id;
    t.setServer({ verdicts: [v(other, 'disagree')] });
    await t.sse();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: second })).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(screen.getByRole('button', { name: first })).toHaveAttribute('aria-pressed', 'true');
  });
});
