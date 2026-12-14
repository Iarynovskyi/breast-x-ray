const LEVEL = { likely: 'ймовірно', possible: 'можливо', unlikely: 'малоймовірно' };
const MARK = { hit: '✓ влучання', miss: '✗ пропуск', false_alarm: '⚠ хибна тривога', negative: '·' };
const RISK = { high: 'першочергово', mid: 'переглянути', low: 'можна відкласти' };

const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');

export function reportLines(r, all = false) {
  const out = [];
  const p = (s = '') => out.push(s);
  p(`Мітки NIH проти моделі: унікальних знімків: ${r.uniqueImages} (досліджень: ${r.studiesTotal})`);
  if (r.studiesTotal > r.uniqueImages) {
    p('  той самий файл NIH надсилався кілька разів, рахується лише останнє дослідження');
  }

  const t = r.sorting;
  const path = t.pathologyDeferred + t.pathologyReview;
  const normal = t.normalDeferred + t.normalReview;
  p('');
  p('Сортування (головне для безпеки): чи потрапили знімки з патологією за NIH у «можна відкласти»');
  p('                         «можна відкласти»   «переглянути» / «першочергово»');
  p(`  з патологією за NIH    ${String(t.pathologyDeferred).padEnd(20)}${t.pathologyReview}`);
  p(`  без патології (норма)  ${String(t.normalDeferred).padEnd(20)}${t.normalReview}`);
  p(
    `  пропущено патологій: ${t.pathologyDeferred} з ${path} (${pct(t.pathologyDeferred, path)}); ` +
      `відкладено норм: ${t.normalDeferred} з ${normal} (${pct(t.normalDeferred, normal)})`,
  );
  p('  Патологія за NIH: будь-яка мітка, крім «No Finding». Ненадійні знімки не відкладаються.');

  p('');
  p('По знімках («виявила»: рівень показу «можливо» або «ймовірно»; «Без патологій» не входить у підсумок):');
  for (const st of r.studies) {
    const dup = st.duplicates ? ` (ще ${st.duplicates}× раніше)` : '';
    const risk = st.unreliable ? 'ненадійний' : (RISK[st.risk] ?? '-');
    const head = `${st.numberLabel}${dup}  ${st.file}  NIH: ${st.labels.join(' | ')}  ризик: ${risk}`;
    if (!st.analyzed) {
      p(`${head}\n    (ще не проаналізовано: ${st.status})`);
      continue;
    }
    p(head);
    for (const row of st.rows) {
      if (!all && row.outcome === 'negative') continue;
      const name = `${row.name_en}${row.approximate ? ' ≈ Infiltration' : ''}`.padEnd(36);
      const lvl = `${LEVEL[row.level]} ${Math.round(row.probability * 100)}%`.padEnd(18);
      p(`    ${name} ${lvl} ${row.truth ? 'є в NIH ' : 'немає   '} ${MARK[row.outcome]}`);
    }
    if (st.unmapped.length) p(`    мітки NIH поза станами моделі: ${st.unmapped.join(', ')}`);
  }

  const summary = (title, c) => {
    const sens = c.hit + c.miss ? pct(c.hit, c.hit + c.miss) : '-';
    p(title);
    p(
      `  влучання: ${c.hit}   пропуски: ${c.miss} (знайдено ${sens} міток NIH)   хибні тривоги: ${c.false_alarm}`,
    );
  };
  p('');
  summary('Підсумок за рівнем показу («можливо» + «ймовірно»):', r.total);
  summary('Підсумок лише «ймовірно»:', r.totalLikely);
  if (r.skipped) p(`  не проаналізовано: ${r.skipped}`);
  p('');
  p(
    'Infiltration NIH зіставлено з «Затемнення в легенях» (Lung Opacity) наближено. Emphysema, Fibrosis, Hernia',
  );
  p('моделлю не оцінюються. Мітки NIH видобуто з текстів звітів автоматично (шумні).');
  p(
    `На ${r.uniqueImages} знімках це ілюстрація. Метрики на великих наборах (MIMIC-CXR test, NIH test): сторінка`,
  );
  p('«Про систему» в MediScan і docs/thesis/testing.md (розділ «Якість моделі»).');
  return out;
}

export function printReport(r, all = false) {
  for (const l of reportLines(r, all)) console.log(l);
}
