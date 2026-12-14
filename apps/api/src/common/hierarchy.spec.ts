import { coveredByCause, shownCauses, SPECIFIC_CAUSES } from './hierarchy';

const p = (name_en: string, probability: number, threshold = 0.3, display_threshold?: number) => ({
  name_en,
  probability,
  threshold,
  is_detected: probability >= threshold,
  display_threshold,
});

describe('ієрархія показу (затемнення, розширене середостіння)', () => {
  it('конкретні причини затемнення: ателектаз, набряк, консолідація, пневмонія, ураження легень', () => {
    expect([...SPECIFIC_CAUSES['Lung Opacity']].sort()).toEqual(
      ['Atelectasis', 'Consolidation', 'Edema', 'Lung Lesion', 'Pneumonia'].sort(),
    );
    expect(SPECIFIC_CAUSES['Enlarged Cardiomediastinum']).toEqual(['Cardiomegaly']);
  });

  it('показана причина («можливо» або «ймовірно») пояснює затемнення', () => {
    const preds = [p('Lung Opacity', 0.9), p('Atelectasis', 0.4), p('Edema', 0.8), p('Pneumonia', 0.1)];
    expect(shownCauses(preds[0], preds)).toEqual(['Atelectasis', 'Edema']);
    expect(coveredByCause(preds[0], preds)).toBe(true);
    expect(coveredByCause(preds[1], preds)).toBe(false);
  });

  it('без показаної причини затемнення лишається', () => {
    const preds = [p('Lung Opacity', 0.9), p('Atelectasis', 0.1), p('Consolidation', 0.2)];
    expect(coveredByCause(preds[0], preds)).toBe(false);
  });

  it('причина нижче порогу показу (spec90), не показана, затемнення лишається', () => {
    const preds = [p('Lung Opacity', 0.9), p('Atelectasis', 0.42, 0.3, 0.6)];
    expect(coveredByCause(preds[0], preds)).toBe(false);
  });

  it('кардіомегалія ховає розширене середостіння, але не навпаки', () => {
    const preds = [p('Enlarged Cardiomediastinum', 0.7), p('Cardiomegaly', 0.6)];
    expect(coveredByCause(preds[0], preds)).toBe(true);
    expect(coveredByCause(preds[1], preds)).toBe(false);
  });
});
