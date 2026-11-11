import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import type { DynamicsRow } from '../dynamics/dynamics';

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

  @ApiPropertyOptional({ description: 'Сховати переглянуті (рецензії — у фазі 2; зараз нічого не змінює)' })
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

export class FindingDto {
  @ApiProperty() name_uk!: string;
  @ApiProperty() name_en!: string;
  @ApiProperty({ enum: ['possible', 'likely'] }) level!: string;
  @ApiProperty() probability!: number;
}

export class TriageDto {
  @ApiProperty({ description: '1 − P(Без патологій)' }) score!: number;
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
  @ApiProperty({ example: 'Апарат' }) sourceLabel!: string;
  @ApiProperty({ enum: ['received', 'analyzing', 'done', 'unreliable', 'failed'] }) status!: string;
  @ApiProperty({ example: 'Готово' }) statusLabel!: string;
  @ApiPropertyOptional({ enum: ['high', 'mid', 'low'] }) risk!: string | null;
  @ApiPropertyOptional({ example: 'Першочергово' }) riskLabel!: string | null;
  @ApiPropertyOptional({ type: TriageDto }) triage!: TriageDto | null;
  @ApiProperty({ type: [FindingDto], description: 'до 3 патологій з рівнем «ймовірно» / «можливо»' })
  findings!: FindingDto[];
  @ApiProperty() warningsCount!: number;
  @ApiProperty({ description: 'рецензії — у фазі 2; зараз завжди false' }) reviewed!: boolean;
  @ApiProperty() hasPrevious!: boolean;
}

export class StudyListDto {
  @ApiProperty({ type: [StudyListItemDto] }) items!: StudyListItemDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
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
  @ApiProperty({ description: 'попередній знімок ненадійний — порівняння лише довідкове' })
  previousUnreliable!: boolean;
  @ApiProperty({
    description: 'рядки по станах: previous, current, delta, label (new / increased / decreased / unchanged)',
  })
  rows!: DynamicsRow[];
}

export class ReportEnDto {
  @ApiProperty({ description: 'чернетка висновку моделі англійською' }) text!: string;
  @ApiProperty({ description: 'речення, вирізані з тексту моделі (порівняння з попереднім, суперечності)' })
  removedSentences!: unknown[];
  @ApiProperty({ example: 'Згенеровано моделлю, потребує перевірки' }) note!: string;
}

export class AnalysisDto {
  @ApiProperty() modelVersion!: string;
  @ApiProperty() thresholdMethod!: string;
  @ApiProperty() processingMs!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ description: '14 станів: id, name_en, name_uk, probability, threshold, is_detected, level' })
  predictions!: unknown[];
  @ApiPropertyOptional({ type: TriageDto }) triage!: TriageDto | null;
  @ApiProperty() inputWarnings!: unknown[];
  @ApiProperty() unreliable!: boolean;
  @ApiPropertyOptional() oodScore!: number | null;
  @ApiProperty() image!: { width: number; height: number };
  @ApiProperty({ description: 'як DICOM перетворено у 8 біт' }) dicom!: unknown;
}

export class StudyDetailDto extends StudyListItemDto {
  @ApiPropertyOptional({ description: 'текст помилки аналізу' }) error!: string | null;
  @ApiPropertyOptional({ type: AnalysisDto }) analysis!: AnalysisDto | null;
  @ApiPropertyOptional({ description: 'короткий структурований висновок українською (за шаблоном)' })
  summaryUk!: string | null;
  @ApiPropertyOptional({ type: ReportEnDto }) reportEn!: ReportEnDto | null;
  @ApiPropertyOptional({ type: PreviousStudyDto }) previous!: PreviousStudyDto | null;
  @ApiPropertyOptional({ type: DynamicsDto }) dynamics!: DynamicsDto | null;
}

export class OhifUrlDto {
  @ApiProperty({ example: 'http://localhost:8043/ohif/viewer?StudyInstanceUIDs=1.2.3' }) url!: string;
}
