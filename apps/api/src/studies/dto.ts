import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import type { DynamicsRow } from '../dynamics/dynamics';
import { ReviewStateDto } from '../reviews/review.dto';
import { type Lang, LANGS } from '../i18n/messages';

export class StudiesQueryDto {
  @ApiPropertyOptional({
    enum: ['main', 'unreliable'],
    default: 'main',
    description: 'Основна черга або «Ненадійні»',
  })
  @IsOptional()
  @IsIn(['main', 'unreliable'])
  queue: 'main' | 'unreliable' = 'main';

  @ApiPropertyOptional({ enum: ['high', 'mid', 'low'], description: 'Фільтр ризику' })
  @IsOptional()
  @IsIn(['high', 'mid', 'low'])
  risk?: 'high' | 'mid' | 'low';

  @ApiPropertyOptional({ description: 'Сховати переглянуті (підтверджені лікарем)' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  hideReviewed?: boolean;

  @ApiPropertyOptional({ description: 'Номер дослідження (431, №0431) або пацієнта (П-0187)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize: number = 50;
}

export class HeatmapQueryDto {
  @ApiProperty({ name: 'class', description: 'id стану 0..13 (як у predictions)', minimum: 0, maximum: 13 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(13)
  class!: number;
}

export class ReportPdfQueryDto {
  @ApiPropertyOptional({
    description: 'id стану 0..13: додати теплову карту цього стану',
    minimum: 0,
    maximum: 13,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(13)
  heatmap?: number;

  @ApiPropertyOptional({ enum: LANGS, description: 'мова PDF; за замовчуванням мова користувача' })
  @IsOptional()
  @IsIn(LANGS)
  lang?: Lang;
}

export class FindingDto {
  @ApiProperty() name_en!: string;
  @ApiProperty({ enum: ['possible', 'likely'], description: 'рівень показу' }) level!: string;
  @ApiProperty() probability!: number;
  @ApiProperty({ description: 'критичний стан (CRITICAL_CLASSES)' }) critical!: boolean;
}

export class TriageDto {
  @ApiProperty({ description: '1 - P(Без патологій)' }) score!: number;
  @ApiProperty() threshold!: number;
  @ApiProperty({ enum: ['review', 'deferrable'] }) decision!: string;
  @ApiPropertyOptional({ description: 'цільова чутливість (0.95 / 0.98)' }) targetSensitivity?: number | null;
}

export class StudyListItemDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty({ example: '№0042' }) numberLabel!: string;
  @ApiProperty({ example: 'П-0017' }) patientCode!: string;
  @ApiProperty() receivedAt!: Date;
  @ApiPropertyOptional() studyDate!: Date | null;
  @ApiProperty({ enum: ['dicom', 'manual'] }) source!: string;
  @ApiProperty({ enum: ['received', 'analyzing', 'done', 'unreliable', 'failed', 'reviewed'] })
  status!: string;
  @ApiPropertyOptional({ enum: ['high', 'mid', 'low'] }) risk!: string | null;
  @ApiPropertyOptional({ type: TriageDto }) triage!: TriageDto | null;
  @ApiProperty({ type: [FindingDto], description: 'до 3 патологій з рівнем «ймовірно» / «можливо»' })
  findings!: FindingDto[];
  @ApiProperty({ description: 'скільки ще знахідок поза трьома основними («+N»)' }) findingsMore!: number;
  @ApiProperty() warningsCount!: number;
  @ApiProperty({ description: 'попередження якості входу: code, severity (warning / severe), message' })
  warnings!: { code: string; severity: string; message: string }[];
  @ApiProperty({ description: 'лікар підтвердив висновок (status = reviewed)' }) reviewed!: boolean;
  @ApiPropertyOptional({ description: 'коли підтверджено' }) reviewedAt!: Date | null;
  @ApiPropertyOptional({ description: 'логін лікаря, що підтвердив' }) reviewedBy!: string | null;
  @ApiPropertyOptional({ description: '«В роботі»: логін лікаря і до коли (м’яке блокування)' }) lock!: {
    login: string;
    until: Date;
  } | null;
  @ApiProperty({ description: 'черга «Ненадійні знімки»' }) unreliable!: boolean;
  @ApiProperty() hasPrevious!: boolean;
  @ApiPropertyOptional({ description: 'ViewPosition проаналізованої серії (PA / AP / …)' })
  viewPosition!: string | null;
  @ApiProperty({
    description:
      'код підпису проєкції (common/view.ts): PA / AP / LL… з DICOM або вибору, frontal_auto, unknown',
  })
  viewCode!: string;
}

export class StudyListDto {
  @ApiProperty({ type: [StudyListItemDto] }) items!: StudyListItemDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    description:
      'лічильники вкладок (main / unreliable) і фільтрів ризику з урахуванням пошуку; byRisk лише для лікаря',
  })
  counts!: { main: number; unreliable: number; byRisk: { high: number; mid: number; low: number } | null };
}

export class PreviousStudyDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty() numberLabel!: string;
  @ApiProperty() receivedAt!: Date;
  @ApiPropertyOptional() studyDate!: Date | null;
  @ApiProperty() status!: string;
  @ApiPropertyOptional() risk!: string | null;
}

export class DynamicsDto {
  @ApiProperty({ description: 'попередній знімок ненадійний, порівняння лише довідкове' })
  previousUnreliable!: boolean;
  @ApiPropertyOptional({
    description: 'попередження до всього порівняння, напр. «Різні проєкції (AP/PA): …»; null: немає',
  })
  warning!: string | null;
  @ApiPropertyOptional({ description: 'ViewPosition попереднього знімка (PA / AP / …)' }) previousView!:
    string | null;
  @ApiPropertyOptional({ description: 'ViewPosition поточного знімка' }) currentView!: string | null;
  @ApiProperty({
    description:
      'рядки по станах: previous, current, delta, label (new / increased / decreased / unchanged / not_comparable)',
  })
  rows!: DynamicsRow[];
}

export class FlaggedSentenceDto {
  @ApiProperty({ description: 'номер речення в sentences' }) index!: number;
  @ApiProperty() sentence!: string;
  @ApiProperty({ description: 'стани (name_en) з рівнем «ймовірно», які речення заперечує' })
  classes!: string[];
  @ApiProperty({ enum: ['contradicts_likely'] }) reason!: string;
}

export class ReportEnDto {
  @ApiProperty({ description: 'чернетка висновку моделі англійською' }) text!: string;
  @ApiProperty({ description: 'текст, розбитий на речення (індекси для flaggedSentences)' })
  sentences!: string[];
  @ApiProperty({
    type: [FlaggedSentenceDto],
    description: 'речення, що заперечують стан з рівнем «ймовірно» (не видаляються, лише підсвічуються)',
  })
  flaggedSentences!: FlaggedSentenceDto[];
  @ApiProperty({ description: 'речення, вирізані з тексту моделі (порівняння з попереднім, суперечності)' })
  removedSentences!: unknown[];
}

export class AnalysisDto {
  @ApiProperty() modelVersion!: string;
  @ApiProperty() thresholdMethod!: string;
  @ApiProperty() processingMs!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({
    description:
      '14 станів: id, name_en, probability (калібрована), threshold, display_threshold, is_detected, ' +
      'level (рівень показу), risk_level (для сортування), model_level (сервіс моделі, довідково), auroc і ' +
      'auroc_source (chexpert_radiologists / nih / mimic_test), low_accuracy (AUROC < 0.75), prevalence (class_stats.json або null), affects_risk, level_note, ' +
      'covered_by (показані конкретні причини загальної ознаки; тоді вона не показується окремим рядком)',
  })
  predictions!: unknown[];
  @ApiProperty({ enum: ['risk', 'spec90'], description: 'поріг показу, з яким оцінено аналіз' })
  displayMethod!: string;
  @ApiPropertyOptional({ type: TriageDto }) triage!: TriageDto | null;
  @ApiProperty() inputWarnings!: unknown[];
  @ApiProperty() unreliable!: boolean;
  @ApiPropertyOptional() oodScore!: number | null;
  @ApiProperty() image!: { width: number; height: number };
  @ApiPropertyOptional({ description: 'ViewPosition проаналізованої серії' }) viewPosition!: string | null;
  @ApiProperty({ description: 'як DICOM перетворено у 8 біт' }) dicom!: unknown;
}

export class NewImagesDto {
  @ApiProperty({ description: 'скільки знімків надійшло після підтвердження' }) count!: number;
  @ApiProperty() at!: Date;
}

export class AnalysisHistoryItemDto {
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ enum: ['initial', 'better_view'] }) reason!: string;
  @ApiPropertyOptional() viewPosition!: string | null;
  @ApiProperty() modelVersion!: string;
  @ApiProperty() current!: boolean;
}

export class PacsExportItemDto {
  @ApiProperty() version!: number;
  @ApiProperty({ enum: ['ai', 'confirmed', 'revoked'] }) kind!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ description: 'серії збережено в Orthanc' }) stored!: boolean;
  @ApiPropertyOptional() forwardedAt!: Date | null;
  @ApiPropertyOptional() error!: string | null;
}

export class StudyDetailDto extends StudyListItemDto {
  @ApiPropertyOptional({
    description:
      'чому такий ризик: risk, deferrableScore, highProbability і стани (name_en, probability, hidden: нижче ' +
      'порогу показу) у групах criticalLikely / strong / criticalPossible / likelyNonCritical / generalStrong ' +
      '(загальні ознаки ≥ межі дають «переглянути») / hiddenPossible; null: нічого',
  })
  riskReason!: unknown;
  @ApiPropertyOptional({
    description: 'демо: мітки NIH проти рівнів моделі (лише з DEMO_SHOW_TRUTH=true і для знімків симулятора)',
  })
  demoTruth!: unknown;
  @ApiPropertyOptional({ type: NewImagesDto, description: 'після підтвердження надійшли нові знімки' })
  newImagesAfterReview!: NewImagesDto | null;
  @ApiProperty({
    type: [AnalysisHistoryItemDto],
    description: 'історія аналізів (повторний: краща проєкція)',
  })
  analysisHistory!: AnalysisHistoryItemDto[];
  @ApiProperty({ type: [PacsExportItemDto], description: 'версії результатів, надісланих в Orthanc / PACS' })
  pacsExports!: PacsExportItemDto[];
  @ApiPropertyOptional({
    type: ReviewStateDto,
    description: 'рецензія лікаря (оцінки, висновок, «В роботі»)',
  })
  review!: ReviewStateDto | null;
  @ApiPropertyOptional({
    description:
      'помилка аналізу: code (ANALYSIS_NO_XRAY / ANALYSIS_REJECTED / ANALYSIS_FAILED / REANALYSIS_FAILED) і detail',
  })
  error!: { code: string; detail: string } | null;
  @ApiPropertyOptional({ type: AnalysisDto }) analysis!: AnalysisDto | null;
  @ApiPropertyOptional({ description: 'короткий структурований висновок за шаблоном мовою користувача' })
  summary!: string | null;
  @ApiPropertyOptional({
    description: 'службове речення про автоматичний шаблон; окрема примітка, не частина висновку',
  })
  summaryNote!: string | null;
  @ApiPropertyOptional({ type: ReportEnDto }) reportEn!: ReportEnDto | null;
  @ApiPropertyOptional({ type: PreviousStudyDto }) previous!: PreviousStudyDto | null;
  @ApiPropertyOptional({ type: DynamicsDto }) dynamics!: DynamicsDto | null;
}

export class StudiesSummaryDto {
  @ApiProperty({ description: 'основна черга (усе, крім ненадійних)' }) main!: number;
  @ApiProperty({ description: 'черга «Ненадійні знімки»' }) unreliable!: number;
  @ApiPropertyOptional({
    description: 'основна черга за ризиком (непереглянуті); null: для ролей без «лікаря»',
  })
  byRisk!: {
    high: number;
    mid: number;
    low: number;
  } | null;
  @ApiProperty({ description: 'нові й ті, що аналізуються' }) pending!: number;
  @ApiProperty({ description: 'помилки аналізу' }) failed!: number;
  @ApiProperty({ description: 'надійшло за останні 24 год (обидві черги)' }) last24h!: number;
  @ApiProperty({ description: 'підтверджено лікарями за 24 год' }) reviewed24h!: number;
  @ApiPropertyOptional({
    description: 'медіана хвилин від надходження до підтвердження: першочергові, підтверджені за 24 год',
  })
  medianToReviewHighMin!: number | null;
  @ApiProperty({ description: 'скільки першочергових досліджень у медіані' })
  medianToReviewHighCount!: number;
}

export class OhifUrlDto {
  @ApiProperty({ example: 'http://localhost:8043/ohif/viewer?StudyInstanceUIDs=1.2.3' }) url!: string;
}
