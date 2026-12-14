import { t, viewText } from '../i18n/messages';
import { FRONTAL_CONFIDENT_BELOW, VIEW_FRONTAL_AUTO, VIEW_UNKNOWN, viewInfo } from './view';

describe('підпис проєкції (common/view.ts)', () => {
  it('з DICOM / вибору лаборанта: код як є, текст зі словника обома мовами', () => {
    expect(viewInfo('pa', null)).toEqual({ code: 'PA', auto: false });
    expect(viewInfo('AP', { oodScore: 0.9, inputWarnings: [] }).code).toBe('AP');
    expect(viewText('uk', 'PA')).toBe('PA (задньо-передня)');
    expect(viewText('en', 'PA')).toBe('PA (posteroanterior)');
    expect(viewText('uk', 'LL')).toBe('бічна');
    expect(viewText('en', 'OBLIQUE')).toBe('OBLIQUE');
  });

  it('«визначити автоматично»: упевнений детектор дає frontal_auto (PA від AP не відрізняє)', () => {
    expect(viewInfo(null, { oodScore: 0.04, inputWarnings: [] })).toEqual({
      code: VIEW_FRONTAL_AUTO,
      auto: true,
    });
    expect(viewInfo('', { oodScore: 0.04, inputWarnings: [] }).code).toBe('frontal_auto');
    expect(t('uk', 'view.frontal_auto')).toBe('фронтальна (авто)');
    expect(t('en', 'view.frontal_auto')).toBe('frontal (auto)');
  });

  it('детектор не впевнений, не фронтальна, незвичне зображення або ще без аналізу: unknown', () => {
    expect(viewInfo(null, { oodScore: FRONTAL_CONFIDENT_BELOW, inputWarnings: [] }).code).toBe(VIEW_UNKNOWN);
    const warn = (code: string) => [{ code, severity: 'severe', message: '' }];
    expect(viewInfo(null, { oodScore: 0.1, inputWarnings: warn('not_frontal') }).code).toBe(VIEW_UNKNOWN);
    expect(viewInfo(null, { oodScore: 0.1, inputWarnings: warn('unusual_image') }).code).toBe(VIEW_UNKNOWN);
    expect(viewInfo(null, { oodScore: 0.1, inputWarnings: warn('not_xray') }).code).toBe(VIEW_UNKNOWN);
    expect(viewInfo(null, { oodScore: 0.1, inputWarnings: warn('maybe_not_xray') }).code).toBe(VIEW_UNKNOWN);
    expect(viewInfo(null, { oodScore: null, inputWarnings: [] }).code).toBe(VIEW_UNKNOWN);
    expect(viewInfo(null, null)).toEqual({ code: VIEW_UNKNOWN, auto: false });
  });
});
