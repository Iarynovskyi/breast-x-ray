import { csvCell, StatsService } from './stats.service';

describe('статистика: допоміжне', () => {
  const svc = new StatsService({ HOSPITAL_TZ: 'Europe/Kyiv' } as never, {} as never, {} as never);

  it('межі періоду — дні в поясі лікарні (включно), з переходом на літній / зимовий час', () => {
    const r = svc.range({ from: '2026-10-24', to: '2026-10-25' }); // 25.10 — перехід на зимовий час
    expect(r.days).toEqual(['2026-10-24', '2026-10-25']);
    expect(r.start.toISOString()).toBe('2026-10-23T21:00:00.000Z'); // 00:00 EEST (+03)
    expect(r.end.toISOString()).toBe('2026-10-25T22:00:00.000Z'); // 00:00 26.10 EET (+02)
    expect(() => svc.range({ from: '2026-11-12', to: '2026-11-11' })).toThrow(/пізніше/);
    expect(() => svc.range({ from: '2025-01-01', to: '2026-11-11' })).toThrow(/рік/);
  });

  it('дата моменту в поясі лікарні', () => {
    expect(svc.localDate(new Date('2026-11-11T22:30:00Z'))).toBe('2026-11-12');
    expect(svc.localDate(new Date('2026-11-12T21:59:00Z'))).toBe('2026-11-12');
  });

  it('CSV: лапки, коми, переноси; формули Excel не виконуються', () => {
    expect(csvCell('просто')).toBe('просто');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('він сказав "так"')).toBe('"він сказав ""так"""');
    expect(csvCell('рядок\nдругий')).toBe('"рядок\nдругий"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('0.95')).toBe('0.95');
  });
});
