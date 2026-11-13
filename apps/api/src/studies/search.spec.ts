import { numberRanges, parseNumberQuery, patientCodePrefixes, searchWhere } from './search';

/** Чи збігається номер дослідження з запитом (як у БД: діапазони). */
const study = (text: string, n: number) => {
  const q = parseNumberQuery(text);
  return Boolean(q && !q.patientOnly && numberRanges(q).some((r) => n >= r.gte && n <= r.lte));
};
/** Чи збігається код пацієнта з запитом (як у БД: startsWith). */
const patient = (text: string, code: string) => {
  const q = parseNumberQuery(text);
  return Boolean(q && patientCodePrefixes(q).some((p) => code.startsWith(p)));
};

describe('пошук: нормалізація номера', () => {
  it.each([
    'П-0187',
    'п-0187',
    'П0187',
    'п187',
    'P-0187',
    'p-187',
    'P187',
    'Р-0187', // кирилична Р, схожа на латинську P
    'П–0187', // тире
    'П—187',
    'П 0187',
    ' П - 187 ',
    '№П-0187',
    'П-№0187',
    'П№187',
  ])('«%s» — пацієнт П-0187', (text) => {
    const q = parseNumberQuery(text);
    expect(q).toMatchObject({ patientOnly: true, core: '187' });
    expect(patient(text, 'П-0187')).toBe(true);
    expect(study(text, 187)).toBe(false); // з префіксом — лише пацієнт
  });

  it.each(['431', '0431', '№0431', '№431', '№ 0431', ' 0431 '])('«%s» — дослідження №0431', (text) => {
    expect(parseNumberQuery(text)).toMatchObject({ patientOnly: false, core: '431' });
    expect(study(text, 431)).toBe(true);
  });

  it.each(['', 'Іваненко', 'П-', '12a', 'П-П-1', '1234567890', 'X-12'])('«%s» — не номер', (text) => {
    expect(parseNumberQuery(text)).toBeNull();
    expect(searchWhere(text)).toBeNull();
  });
});

describe('пошук: часткові збіги', () => {
  it('без нулів — номер, що починається з цифр', () => {
    expect(study('43', 43)).toBe(true);
    expect(study('43', 431)).toBe(true);
    expect(study('43', 4399)).toBe(true);
    expect(study('43', 1043)).toBe(false);
    expect(study('43', 44)).toBe(false);
    expect(study('1', 18)).toBe(true);
  });

  it('провідні нулі фіксують позицію у записі №0043', () => {
    expect(study('0043', 43)).toBe(true);
    expect(study('0043', 431)).toBe(false);
    expect(study('004', 43)).toBe(true);
    expect(study('004', 49)).toBe(true);
    expect(study('004', 431)).toBe(false);
    expect(study('04', 431)).toBe(true);
    expect(study('00431', 431)).toBe(true);
  });

  it('код пацієнта — так само', () => {
    expect(patient('18', 'П-0018')).toBe(true);
    expect(patient('18', 'П-0187')).toBe(true);
    expect(patient('18', 'П-1870')).toBe(true);
    expect(patient('18', 'П-0218')).toBe(false);
    expect(patient('0018', 'П-0187')).toBe(false);
    expect(patient('018', 'П-0187')).toBe(true);
    expect(patient('P-12345', 'П-12345')).toBe(true);
  });

  it('без префікса — і номер дослідження, і код пацієнта', () => {
    const w = searchWhere('№0043');
    expect(w?.OR).toEqual([
      { number: { gte: 43, lte: 43 } },
      { patient: { code: { startsWith: 'П-0043' } } },
    ]);
    const p = searchWhere('p43');
    expect(p?.OR).toEqual([
      { patient: { code: { startsWith: 'П-0043' } } },
      { patient: { code: { startsWith: 'П-043' } } },
      { patient: { code: { startsWith: 'П-43' } } },
    ]);
  });
});
