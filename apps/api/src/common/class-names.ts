/** Українські назви 14 станів (як name_uk у labels.json пакета моделі) — для текстів правил без конкретного знімка. */
export const CLASS_NAME_UK: Readonly<Record<string, string>> = {
  Atelectasis: 'Ателектаз',
  Cardiomegaly: 'Кардіомегалія',
  Consolidation: 'Консолідація',
  Edema: 'Набряк легень',
  'Enlarged Cardiomediastinum': 'Розширення середостіння',
  Fracture: 'Перелом',
  'Lung Lesion': 'Ураження легень',
  'Lung Opacity': 'Затемнення в легенях',
  'No Finding': 'Без патологій',
  'Pleural Effusion': 'Плевральний випіт',
  'Pleural Other': 'Інші плевральні патології',
  Pneumonia: 'Пневмонія',
  Pneumothorax: 'Пневмоторакс',
  'Support Devices': 'Медичні пристрої',
};

/** «плевральний випіт» — назва з малої літери для середини речення. */
export function classNameLower(nameEn: string, nameUk?: string): string {
  return (nameUk ?? CLASS_NAME_UK[nameEn] ?? nameEn).toLocaleLowerCase('uk-UA');
}
