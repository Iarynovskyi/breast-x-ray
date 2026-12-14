import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { patientCodeLabel } from '../common/format';
import { MESSAGES } from './messages';

const common = (lang: 'en' | 'uk') =>
  JSON.parse(
    readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'locales', lang, 'common.json'), 'utf8'),
  ) as Record<string, Record<string, string>>;

describe('словники api і web', () => {
  it.each(['en', 'uk'] as const)('%s: стани, рівні, ризик, правила: однакові', (lang) => {
    const web = common(lang);
    const server = MESSAGES[lang] as Record<string, string>;
    for (const group of ['class', 'level'] as const) {
      for (const [k, v] of Object.entries(web[group])) {
        if (`${group}.${k}` in server)
          expect([`${group}.${k}`, server[`${group}.${k}`]]).toEqual([`${group}.${k}`, v]);
      }
    }
    for (const k of Object.keys(server).filter((x) => x.startsWith('class.'))) {
      expect(web.class[k.slice('class.'.length)]).toBe(server[k]);
    }
    for (const k of ['high', 'mid', 'low']) expect(server[`risk.${k}`]).toBe(web.risk[k]);
    expect(server['rule.levelDisplay']).toBe(web.rules.levelDisplay);
    expect(server['pdf.disclaimer']).toBe(web.disclaimer);
  });

  it('ключі en і uk однакові', () => {
    expect(Object.keys(MESSAGES.uk).sort()).toEqual(Object.keys(MESSAGES.en).sort());
  });
});

describe('код пацієнта для показу', () => {
  it('англійською: P-, українською, П-', () => {
    expect(patientCodeLabel('П-0023', 'en')).toBe('P-0023');
    expect(patientCodeLabel('П-0023', 'uk')).toBe('П-0023');
  });
});
