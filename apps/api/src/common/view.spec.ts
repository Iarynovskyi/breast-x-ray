import { FRONTAL_CONFIDENT_BELOW, VIEW_FRONTAL_AUTO_UK, VIEW_UNKNOWN_UK, viewInfo } from './view';

describe('підпис проєкції (common/view.ts)', () => {
  it('з DICOM / вибору лаборанта — як є (PDF — повна назва)', () => {
    expect(viewInfo('pa', null)).toEqual({ label: 'PA', labelLong: 'PA (задньо-передня)', auto: false });
    expect(viewInfo('AP', { oodScore: 0.9, inputWarnings: [] }).label).toBe('AP');
    expect(viewInfo('LL', null).labelLong).toBe('бічна');
  });

  it('«визначити автоматично»: детектор упевнений — «фронтальна (авто)» (PA від AP не відрізняє)', () => {
    const v = viewInfo(null, { oodScore: 0.04, inputWarnings: [] });
    expect(v).toEqual({ label: VIEW_FRONTAL_AUTO_UK, labelLong: VIEW_FRONTAL_AUTO_UK, auto: true });
    expect(viewInfo('', { oodScore: 0.04, inputWarnings: [] }).label).toBe('фронтальна (авто)');
  });

  it('детектор не впевнений, не фронтальна, незвичне зображення або ще без аналізу — «проєкція не визначена»', () => {
    expect(viewInfo(null, { oodScore: FRONTAL_CONFIDENT_BELOW, inputWarnings: [] }).label).toBe(
      VIEW_UNKNOWN_UK,
    );
    expect(
      viewInfo(null, {
        oodScore: 0.1,
        inputWarnings: [{ code: 'not_frontal', severity: 'severe', message: '' }],
      }).label,
    ).toBe(VIEW_UNKNOWN_UK);
    expect(
      viewInfo(null, {
        oodScore: 0.1,
        inputWarnings: [{ code: 'unusual_image', severity: 'severe', message: '' }],
      }).label,
    ).toBe(VIEW_UNKNOWN_UK);
    expect(viewInfo(null, { oodScore: null, inputWarnings: [] }).label).toBe(VIEW_UNKNOWN_UK);
    expect(viewInfo(null, null)).toEqual({ label: VIEW_UNKNOWN_UK, labelLong: VIEW_UNKNOWN_UK, auto: false });
  });
});
