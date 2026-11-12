import { fireEvent, screen } from '@testing-library/react';

import { renderUi } from '../../test/render';
import { DEFAULT_VIEW, Viewer } from './Viewer';

describe('переглядач: клавіатура', () => {
  it('+ / − / стрілки / I / 0 змінюють вигляд; фокус можна поставити клавішею Tab', () => {
    const onView = vi.fn();
    renderUi(<Viewer src="/x.png" alt="Знімок" view={{ ...DEFAULT_VIEW, zoom: 2 }} onView={onView} />);
    const v = screen.getByRole('img', { name: /^Знімок\. Клавіші/ });
    expect(v).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(v, { key: '+' });
    expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 2.5 }));
    fireEvent.keyDown(v, { key: '-' });
    expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 1.6 }));
    fireEvent.keyDown(v, { key: 'ArrowLeft' });
    expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ panX: 40 }));
    fireEvent.keyDown(v, { key: 'i' });
    expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ invert: true }));
    fireEvent.keyDown(v, { key: '0' });
    expect(onView).toHaveBeenLastCalledWith(DEFAULT_VIEW);
    const n = onView.mock.calls.length;
    fireEvent.keyDown(v, { key: '+', ctrlKey: true }); // масштаб браузера не перехоплюємо
    fireEvent.keyDown(v, { key: 'x' });
    expect(onView).toHaveBeenCalledTimes(n);
  });
});
