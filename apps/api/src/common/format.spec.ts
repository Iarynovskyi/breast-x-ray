import { parseDicomDateTime, parseDicomOffset, studyLabel, tzOffsetMinutes } from './format';

const KYIV = { timeZone: 'Europe/Kyiv' };

describe('parseDicomDateTime — час DICOM як місцевий час лікарні', () => {
  it('Київ узимку (UTC+2): 21:13 за апаратом = 19:13 UTC (баг: показувалось 23:13)', () => {
    expect(parseDicomDateTime('20261111', '211300', KYIV)?.toISOString()).toBe('2026-11-11T19:13:00.000Z');
  });

  it('Київ улітку (UTC+3)', () => {
    expect(parseDicomDateTime('20260715', '091530.123456', KYIV)?.toISOString()).toBe(
      '2026-07-15T06:15:30.000Z',
    );
  });

  it('перехід на зимовий час (25.10.2026, 04:00 -> 03:00): до і після', () => {
    expect(parseDicomDateTime('20261025', '020000', KYIV)?.toISOString()).toBe('2026-10-24T23:00:00.000Z');
    expect(parseDicomDateTime('20261025', '050000', KYIV)?.toISOString()).toBe('2026-10-25T03:00:00.000Z');
  });

  it('після переходу на літній час (29.03.2026, 03:00 -> 04:00)', () => {
    expect(parseDicomDateTime('20260329', '120000', KYIV)?.toISOString()).toBe('2026-03-29T09:00:00.000Z');
  });

  it('TimezoneOffsetFromUTC з DICOM має перевагу над поясом лікарні', () => {
    expect(parseDicomDateTime('20261111', '211300', { ...KYIV, offset: '+0100' })?.toISOString()).toBe(
      '2026-11-11T20:13:00.000Z',
    );
    expect(parseDicomDateTime('20261111', '211300', { ...KYIV, offset: 'garbage' })?.toISOString()).toBe(
      '2026-11-11T19:13:00.000Z',
    );
  });

  it('інший пояс лікарні', () => {
    expect(parseDicomDateTime('20261111', '120000', { timeZone: 'UTC' })?.toISOString()).toBe(
      '2026-11-11T12:00:00.000Z',
    );
  });

  it('скорочений або порожній час — 00:00; без дати — null', () => {
    expect(parseDicomDateTime('20261111', '0930', KYIV)?.toISOString()).toBe('2026-11-11T07:30:00.000Z');
    expect(parseDicomDateTime('20261111', '', KYIV)?.toISOString()).toBe('2026-11-10T22:00:00.000Z');
    expect(parseDicomDateTime('', '120000', KYIV)).toBeNull();
    expect(parseDicomDateTime(undefined, undefined, KYIV)).toBeNull();
  });

  it('неіснуючі дата й час — null, без переносу на інший день', () => {
    expect(parseDicomDateTime('20261332', '120000', KYIV)).toBeNull();
    expect(parseDicomDateTime('20260230', '120000', KYIV)).toBeNull();
    expect(parseDicomDateTime('20261111', '256000', KYIV)).toBeNull();
  });
});

describe('допоміжні', () => {
  it('зсув поясу', () => {
    expect(tzOffsetMinutes('Europe/Kyiv', Date.UTC(2026, 10, 11))).toBe(120);
    expect(tzOffsetMinutes('Europe/Kyiv', Date.UTC(2026, 6, 1))).toBe(180);
  });

  it('TimezoneOffsetFromUTC', () => {
    expect(parseDicomOffset('+0200')).toBe(120);
    expect(parseDicomOffset('-0530')).toBe(-330);
    expect(parseDicomOffset('')).toBeNull();
  });

  it('номер дослідження', () => {
    expect(studyLabel(42)).toBe('№0042');
  });
});
