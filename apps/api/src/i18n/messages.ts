export const LANGS = ['en', 'uk'] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = 'en';

export function isLang(v: unknown): v is Lang {
  return typeof v === 'string' && (LANGS as readonly string[]).includes(v);
}

const en = {
  'class.Atelectasis': 'Atelectasis',
  'class.Cardiomegaly': 'Cardiomegaly',
  'class.Consolidation': 'Consolidation',
  'class.Edema': 'Pulmonary edema',
  'class.Enlarged Cardiomediastinum': 'Enlarged cardiomediastinum',
  'class.Fracture': 'Fracture',
  'class.Lung Lesion': 'Lung lesion',
  'class.Lung Opacity': 'Lung opacity',
  'class.No Finding': 'No finding',
  'class.Pleural Effusion': 'Pleural effusion',
  'class.Pleural Other': 'Other pleural abnormality',
  'class.Pneumonia': 'Pneumonia',
  'class.Pneumothorax': 'Pneumothorax',
  'class.Support Devices': 'Support devices',

  'level.likely': 'likely',
  'level.possible': 'possible',
  'level.unlikely': 'unlikely',
  'risk.high': 'Priority',
  'risk.mid': 'Review',
  'risk.low': 'Can wait',
  'verdict.agree': 'agree',
  'verdict.disagree': 'disagree',
  'source.dicom': 'device (DICOM)',
  'source.manual': 'manual upload',
  'view.PA': 'PA (posteroanterior)',
  'view.AP': 'AP (anteroposterior)',
  'view.LL': 'lateral',
  'view.LATERAL': 'lateral',
  'view.frontal_auto': 'frontal (auto)',
  'view.unknown': 'view not determined',
  'relative.times': '{{x}}× more often than usual',
  'relative.max': '10×+ more often than usual',

  'warning.low_resolution':
    'Low image resolution ({{h}}×{{w}} px): small details (fractures, nodules) may be lost.',
  'warning.too_small': 'Image too small ({{h}}×{{w}} px) for analysis: result is unreliable.',
  'warning.too_dark': 'Image too dark (mean brightness {{mean}}/255).',
  'warning.too_bright': 'Image too bright / overexposed (mean brightness {{mean}}/255).',
  'warning.low_contrast': 'Very low contrast (std {{std}}): possibly a photo of a screen or faded film.',
  'warning.blurry': 'Image is strongly blurred (Laplacian variance {{lap}}).',
  'warning.colored':
    'Colour image: an X-ray should be greyscale. Possibly a photo of a screen or not an X-ray.',
  'warning.not_xray_color': 'Brightly coloured image. This does not look like an X-ray.',
  'warning.not_xray': 'This does not look like an X-ray (a photo, document or another image), retake.',
  'warning.maybe_not_xray': 'Check that this is an X-ray: the image may not be a chest X-ray.',
  'warning.not_frontal':
    'This does not look like a frontal (PA/AP) chest X-ray (lateral view or another image).',
  'warning.unusual_image': 'The image differs substantially from the X-rays the model was trained on.',
  'warning.uniform': 'The image is uniform (brightness range {{range}} of 255): there is no X-ray on it.',
  'warning.no_structure':
    'No anatomical structure in the image (noise or a smooth gradient): this is not an X-ray.',

  'rule.level':
    '“Likely”: calibrated probability of at least {{likely}}; “possible”: above the threshold for the condition but below {{likely}}; otherwise “unlikely”.',
  'rule.levelDisplay':
    'The display threshold for “possible” is the stricter of the sorting threshold and the 90% specificity threshold; critical conditions are always shown at the sorting threshold.',
  'rule.noFindingCap':
    '“No finding” is never above “possible” if the model found at least one pathology (above its threshold).',
  'rule.percent': 'Percentages are calibrated model probabilities.',

  'audit.login': 'sign-in',
  'audit.login_failed': 'failed sign-in',
  'audit.login_rate_limited': 'sign-in blocked by IP',
  'audit.logout': 'sign-out',
  'audit.session_expired': 'session ended (timeout)',
  'audit.password_changed': 'password changed',
  'audit.password_reset': 'password reset',
  'audit.user_created': 'user created',
  'audit.user_disabled': 'user disabled',
  'audit.user_enabled': 'user enabled',
  'audit.user_roles_changed': 'roles changed',
  'audit.study_opened': 'study opened',
  'audit.study_taken_over': 'study taken over',
  'audit.review_saved': 'draft saved',
  'audit.review_confirmed': 'conclusion confirmed',
  'audit.review_unconfirmed': 'confirmation revoked',
  'audit.pdf_exported': 'PDF export',
  'audit.ohif_opened': 'OHIF opened',
  'audit.study_uploaded': 'images uploaded',
  'audit.study_extra_images': 'extra images',
  'audit.study_reanalyzed': 're-analysis',
  'audit.results_exported': 'results to PACS',
  'audit.settings_changed': 'settings changed',
  'audit.stats_exported': 'statistics export',
  'audit.audit_exported': 'audit log export',
  'audit.locale_changed': 'language changed',

  'sr.triage': 'score {{score}}, threshold {{threshold}}',
  'sr.triageTarget': ', target sensitivity {{target}}',

  'pdf.disclaimer': 'Not a medical device. The physician makes the final decision.',
  'pdf.title': 'MediScan · chest X-ray report',
  'pdf.docTitle': 'MediScan: study {{number}}',
  'pdf.subject': 'Chest X-ray report',
  'pdf.generated': 'Report of {{date}}',
  'pdf.patientCode': 'Patient (internal no.)',
  'pdf.study': 'Study',
  'pdf.studyDate': 'Image date',
  'pdf.view': 'View',
  'pdf.source': 'Source',
  'pdf.received': 'Received',
  'pdf.patientName': 'Patient (DICOM)',
  'pdf.patientId': 'Patient ID',
  'pdf.risk': 'Sorting risk',
  'pdf.riskScore': 'score {{score}}, “can wait” threshold {{threshold}}',
  'pdf.riskSensitivity': ' (sensitivity {{pct}})',
  'pdf.riskUnreliable': 'unreliable image, not assessed by the model',
  'pdf.riskNone': 'none (analysis failed, review without the model)',
  'pdf.image': 'Image',
  'pdf.heatmap': 'Heatmap: {{name}}, {{pct}}',
  'pdf.heatmapUnavailable': 'Heatmap unavailable: the model service is not responding.',
  'pdf.heatmapNone': 'No findings at the “possible” or “likely” level, no heatmap added.',
  'pdf.modelReport': 'Model-generated report (draft)',
  'pdf.modelReportNote':
    'Generated automatically by the model; not reviewed by a physician and not part of the conclusion.',
  'pdf.modelContradicts': 'contradicts the classification',
  'pdf.states': 'Conditions: model and physician',
  'pdf.colState': 'Condition',
  'pdf.colLevel': 'Level',
  'pdf.colProb': 'Prob.',
  'pdf.colDoctor': 'Physician',
  'pdf.colComment': 'Comment',
  'pdf.noResults': 'No model results (analysis failed).',
  'pdf.conclusion': 'Physician’s conclusion',
  'pdf.confirmed': 'Confirmed by: {{login}} · {{date}}',
  'pdf.footerModel': 'Model: {{model}}, thresholds {{method}}',
  'pdf.footerPage': 'page {{page}} of {{pages}}',
  'pdf.footerId': 'Report ID: {{id}}',
  'pdf.systemTitle': 'MediScan · system result (chest X-ray)',
  'pdf.systemDocTitle': 'MediScan: study {{number}}, system result',
  'pdf.systemSubject': 'Chest X-ray: system result, not confirmed by a physician',
  'pdf.systemBanner': 'SYSTEM RESULT, NOT CONFIRMED BY A PHYSICIAN',
  'pdf.systemBannerNote':
    'Automatic analysis without a physician’s review. There is no physician’s conclusion; this is not a diagnosis and not a medical document.',
  'pdf.systemWatermark': 'System result, not confirmed by a physician',
  'pdf.systemRisk': 'Sorting category (system)',
  'pdf.systemStates': 'Conditions: system assessment',
  'pdf.systemDraft': 'Draft description (model, not reviewed by a physician)',
  'pdf.filename': 'MediScan_{{number}}_{{date}}.pdf',
} as const;

export type Dict = Record<keyof typeof en, string>;
export type MessageKey = keyof typeof en;

const uk: Dict = {
  'class.Atelectasis': 'Ателектаз',
  'class.Cardiomegaly': 'Кардіомегалія',
  'class.Consolidation': 'Консолідація',
  'class.Edema': 'Набряк легень',
  'class.Enlarged Cardiomediastinum': 'Розширення середостіння',
  'class.Fracture': 'Перелом',
  'class.Lung Lesion': 'Ураження легень',
  'class.Lung Opacity': 'Затемнення в легенях',
  'class.No Finding': 'Без патологій',
  'class.Pleural Effusion': 'Плевральний випіт',
  'class.Pleural Other': 'Інші плевральні патології',
  'class.Pneumonia': 'Пневмонія',
  'class.Pneumothorax': 'Пневмоторакс',
  'class.Support Devices': 'Медичні пристрої',

  'level.likely': 'ймовірно',
  'level.possible': 'можливо',
  'level.unlikely': 'малоймовірно',
  'risk.high': 'Першочергово',
  'risk.mid': 'Переглянути',
  'risk.low': 'Можна відкласти',
  'verdict.agree': 'згоден',
  'verdict.disagree': 'не згоден',
  'source.dicom': 'апарат (DICOM)',
  'source.manual': 'вручну',
  'view.PA': 'PA (задньо-передня)',
  'view.AP': 'AP (передньо-задня)',
  'view.LL': 'бічна',
  'view.LATERAL': 'бічна',
  'view.frontal_auto': 'фронтальна (авто)',
  'view.unknown': 'проєкція не визначена',
  'relative.times': 'у {{x}}× частіше, ніж зазвичай',
  'relative.max': 'у 10×+ частіше, ніж зазвичай',

  'warning.low_resolution':
    'Низька роздільність знімка ({{h}}×{{w}} px): дрібні деталі (переломи, вузлики) можуть загубитися.',
  'warning.too_small': 'Зображення замале ({{h}}×{{w}} px) для аналізу: результат ненадійний.',
  'warning.too_dark': 'Знімок занадто темний (середня яскравість {{mean}}/255).',
  'warning.too_bright': 'Знімок занадто світлий / пересвічений (середня яскравість {{mean}}/255).',
  'warning.low_contrast': 'Дуже низький контраст (std {{std}}): можливо, фото з екрана або вицвіла плівка.',
  'warning.blurry': 'Знімок сильно розмитий (дисперсія лапласіана {{lap}}).',
  'warning.colored':
    'Кольорове зображення: рентген має бути відтінками сірого. Можливо, це фото екрана або не рентген.',
  'warning.not_xray_color': 'Яскраво кольорове зображення. Схоже, це не рентгенівський знімок.',
  'warning.not_xray': 'Схоже, це не рентгенограма (фото, документ або інше зображення), перезніміть.',
  'warning.maybe_not_xray':
    'Перевірте, чи це рентгенограма: зображення може не бути рентгенограмою грудної клітки.',
  'warning.not_frontal':
    'Схоже, це не фронтальна (PA/AP) рентгенограма грудної клітки (бічна проєкція або інше зображення).',
  'warning.unusual_image': 'Зображення суттєво відрізняється від рентгенограм, на яких навчалася модель.',
  'warning.uniform': 'Зображення однотонне (розмах яскравості {{range}} з 255): на ньому немає знімка.',
  'warning.no_structure':
    'На зображенні немає анатомічної структури (шум або плавний градієнт): схоже, це не рентгенограма.',

  'rule.level':
    '«Ймовірно»: калібрована ймовірність не менше {{likely}}; «можливо»: вище порогу стану, але менше {{likely}}; інакше «малоймовірно».',
  'rule.levelDisplay':
    'Поріг показу «можливо»: суворіший з порогу сортування і порогу 90% специфічності; критичні стани показуються завжди за порогом сортування.',
  'rule.noFindingCap':
    '«Без патологій» не буває вище «можливо», якщо модель знайшла хоча б одну патологію (вище її порогу).',
  'rule.percent': 'Відсоток: калібрована ймовірність моделі.',

  'audit.login': 'вхід',
  'audit.login_failed': 'невдалий вхід',
  'audit.login_rate_limited': 'блокування входу за IP',
  'audit.logout': 'вихід',
  'audit.session_expired': 'сесію завершено (тайм-аут)',
  'audit.password_changed': 'зміна пароля',
  'audit.password_reset': 'скидання пароля',
  'audit.user_created': 'створено користувача',
  'audit.user_disabled': 'вимкнено користувача',
  'audit.user_enabled': 'увімкнено користувача',
  'audit.user_roles_changed': 'змінено ролі',
  'audit.study_opened': 'відкрито дослідження',
  'audit.study_taken_over': 'взято на себе',
  'audit.review_saved': 'збережено чернетку',
  'audit.review_confirmed': 'підтверджено висновок',
  'audit.review_unconfirmed': 'скасовано підтвердження',
  'audit.pdf_exported': 'експорт PDF',
  'audit.ohif_opened': 'відкрито OHIF',
  'audit.study_uploaded': 'завантажено знімки',
  'audit.study_extra_images': 'додаткові знімки',
  'audit.study_reanalyzed': 'повторний аналіз',
  'audit.results_exported': 'результати в PACS',
  'audit.settings_changed': 'змінено налаштування',
  'audit.stats_exported': 'експорт статистики',
  'audit.audit_exported': 'експорт журналу',
  'audit.locale_changed': 'змінено мову',

  'sr.triage': 'бал {{score}}, поріг {{threshold}}',
  'sr.triageTarget': ', ціль чутливості {{target}}',

  'pdf.disclaimer': 'Не є медичним виробом. Рішення приймає лікар.',
  'pdf.title': 'MediScan · висновок рентгенограми грудної клітки',
  'pdf.docTitle': 'MediScan: дослідження {{number}}',
  'pdf.subject': 'Висновок рентгенограми грудної клітки',
  'pdf.generated': 'Звіт від {{date}}',
  'pdf.patientCode': 'Пацієнт (внутр. №)',
  'pdf.study': 'Дослідження',
  'pdf.studyDate': 'Дата знімка',
  'pdf.view': 'Проєкція',
  'pdf.source': 'Джерело',
  'pdf.received': 'Надійшло',
  'pdf.patientName': 'Пацієнт (DICOM)',
  'pdf.patientId': 'ID пацієнта',
  'pdf.risk': 'Ризик сортування',
  'pdf.riskScore': 'бал {{score}}, поріг «можна відкласти» {{threshold}}',
  'pdf.riskSensitivity': ' (чутливість {{pct}})',
  'pdf.riskUnreliable': 'ненадійний знімок, модель не оцінювала',
  'pdf.riskNone': 'немає (аналіз не вдався, перегляд без моделі)',
  'pdf.image': 'Знімок',
  'pdf.heatmap': 'Теплова карта: {{name}}, {{pct}}',
  'pdf.heatmapUnavailable': 'Теплова карта недоступна: сервіс моделі не відповідає.',
  'pdf.heatmapNone': 'Знахідок з рівнем «можливо» або «ймовірно» немає, теплова карта не додана.',
  'pdf.modelReport': 'Опис, згенерований моделлю (чернетка)',
  'pdf.modelReportNote': 'Згенеровано моделлю автоматично; не перевірено лікарем, не є частиною висновку.',
  'pdf.modelContradicts': 'суперечить класифікації',
  'pdf.states': 'Стани: оцінка моделі і лікаря',
  'pdf.colState': 'Стан',
  'pdf.colLevel': 'Рівень',
  'pdf.colProb': 'Ймовірн.',
  'pdf.colDoctor': 'Лікар',
  'pdf.colComment': 'Коментар',
  'pdf.noResults': 'Результатів моделі немає (аналіз не вдався).',
  'pdf.conclusion': 'Висновок лікаря',
  'pdf.confirmed': 'Підтвердив: {{login}} · {{date}}',
  'pdf.footerModel': 'Модель: {{model}}, пороги {{method}}',
  'pdf.footerPage': 'сторінка {{page}} з {{pages}}',
  'pdf.footerId': 'ID звіту: {{id}}',
  'pdf.systemTitle': 'MediScan · результат системи (рентгенограма грудної клітки)',
  'pdf.systemDocTitle': 'MediScan: дослідження {{number}}, результат системи',
  'pdf.systemSubject': 'Рентгенограма грудної клітки: результат системи, не підтверджено лікарем',
  'pdf.systemBanner': 'РЕЗУЛЬТАТ СИСТЕМИ, НЕ ПІДТВЕРДЖЕНО ЛІКАРЕМ',
  'pdf.systemBannerNote':
    'Автоматичний аналіз без перевірки лікарем. Висновку лікаря немає; це не діагноз і не медичний документ.',
  'pdf.systemWatermark': 'Результат системи, не підтверджено лікарем',
  'pdf.systemRisk': 'Категорія сортування (система)',
  'pdf.systemStates': 'Стани: оцінка системи',
  'pdf.systemDraft': 'Чернетка опису (модель, не перевірено лікарем)',
  'pdf.filename': 'MediScan_{{number}}_{{date}}.pdf',
};

export const MESSAGES: Record<Lang, Dict> = { en, uk };

export function t(lang: Lang, key: MessageKey, params: Record<string, string | number> = {}): string {
  const tpl = MESSAGES[lang][key] ?? MESSAGES.en[key] ?? key;
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => (k in params ? String(params[k]) : ''));
}

export function className(lang: Lang, nameEn: string): string {
  const key = `class.${nameEn}` as MessageKey;
  return key in MESSAGES[lang] ? MESSAGES[lang][key] : nameEn;
}

export function classNameLower(lang: Lang, nameEn: string): string {
  const n = className(lang, nameEn);
  return n.charAt(0).toLocaleLowerCase(lang === 'uk' ? 'uk-UA' : 'en-GB') + n.slice(1);
}

export const INTL_LOCALE: Record<Lang, string> = { en: 'en-GB', uk: 'uk-UA' };

export function percent(lang: Lang, v: number, digits = 0): string {
  return new Intl.NumberFormat(INTL_LOCALE[lang], {
    style: 'percent',
    maximumFractionDigits: digits,
  }).format(v);
}

export function viewText(lang: Lang, code: string): string {
  const key = `view.${code}` as MessageKey;
  return key in MESSAGES[lang] ? MESSAGES[lang][key] : code;
}
