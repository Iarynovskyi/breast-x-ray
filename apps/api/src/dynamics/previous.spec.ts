import { comparableAsPrevious, type PreviousCandidate, previousLinks } from './previous';

let n = 0;
function study(id: string, over: Partial<PreviousCandidate> = {}): PreviousCandidate {
  n++;
  return {
    id,
    number: n,
    studyDate: null,
    receivedAt: new Date(Date.UTC(2026, 10, 19, 9, n)),
    status: 'done',
    unreliable: false,
    analysisId: `a-${id}`,
    ...over,
  };
}

describe('попередній знімок для динаміки (dynamics/previous.ts)', () => {
  it('ненадійний посередині ланцюжка пропускається: №3 порівнюється з №1, а не з селфі №2', () => {
    const s1 = study('s1');
    const s2 = study('s2', { status: 'unreliable', unreliable: true });
    const s3 = study('s3');
    const links = previousLinks([s3, s1, s2]);
    expect(links.get('s1')).toBeNull();
    expect(links.get('s2')).toBe('s1');
    expect(links.get('s3')).toBe('s1');
  });

  it('пропускаються без аналізу, в аналізі, з помилкою; підтверджений (reviewed) — придатний', () => {
    const chain = [
      study('ok', { status: 'reviewed' }),
      study('queued', { status: 'received', analysisId: null }),
      study('running', { status: 'analyzing', analysisId: null }),
      study('failed', { status: 'failed', analysisId: null }),
      study('unrel-reviewed', { status: 'reviewed', unreliable: true }),
      study('last'),
    ];
    const links = previousLinks(chain);
    for (const id of ['queued', 'running', 'failed', 'unrel-reviewed', 'last'])
      expect(links.get(id)).toBe('ok');
  });

  it('лише ненадійні раніше — попереднього немає (hasPrevious = false)', () => {
    const links = previousLinks([study('u1', { status: 'unreliable', unreliable: true }), study('cur')]);
    expect(links.get('cur')).toBeNull();
  });

  it('хронологія — за датою з DICOM, а не за порядком надходження', () => {
    const late = study('late', { studyDate: new Date('2026-11-18T10:00:00Z') });
    const early = study('early', { studyDate: new Date('2026-11-01T10:00:00Z') });
    const links = previousLinks([late, early]);
    expect(links.get('late')).toBe('early');
    expect(links.get('early')).toBeNull();
  });

  it('comparableAsPrevious', () => {
    expect(comparableAsPrevious({ status: 'done', unreliable: false, analysisId: 'a' })).toBe(true);
    expect(comparableAsPrevious({ status: 'done', unreliable: true, analysisId: 'a' })).toBe(false);
    expect(comparableAsPrevious({ status: 'done', unreliable: false, analysisId: null })).toBe(false);
    expect(comparableAsPrevious({ status: 'failed', unreliable: false, analysisId: 'a' })).toBe(false);
  });
});
