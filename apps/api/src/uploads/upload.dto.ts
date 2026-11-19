import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

import type { InputWarning } from '../common/types';

const empty = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

/** Поля форми multipart (рядки). Файли — у полі files (1–20). */
export class UploadFormDto {
  @ApiPropertyOptional({
    description: 'Номер пацієнта в системі (П-0042) для повторного знімка; порожньо — новий',
  })
  @IsOptional()
  @Transform(empty)
  @IsString()
  @MaxLength(20)
  patientCode?: string;

  @ApiPropertyOptional({
    enum: ['auto', 'PA', 'AP'],
    description: 'Проєкція для JPEG / PNG (DICOM — з файлу)',
  })
  @IsOptional()
  @Transform(empty)
  @IsIn(['auto', 'PA', 'AP'])
  view?: 'auto' | 'PA' | 'AP';

  @ApiPropertyOptional({ enum: ['desktop', 'mobile'] })
  @IsOptional()
  @Transform(empty)
  @IsIn(['desktop', 'mobile'])
  device?: 'desktop' | 'mobile';

  @ApiPropertyOptional({
    enum: ['file', 'selected'],
    description: 'Після 409 PATIENT_CONFLICT: file — пацієнт з DICOM, selected — вибраний у формі',
  })
  @IsOptional()
  @Transform(empty)
  @IsIn(['file', 'selected'])
  patientChoice?: 'file' | 'selected';
}

export class UploadsQueryDto {
  @ApiPropertyOptional({ enum: ['desktop', 'mobile'] })
  @IsOptional()
  @IsIn(['desktop', 'mobile'])
  device?: 'desktop' | 'mobile';

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 30;
}

export class PatientsQueryDto {
  @ApiProperty({ description: 'Початок номера: «П-01», «0187», «187»' })
  @IsString()
  @MaxLength(20)
  @Matches(/^[\sПпPp№-]*\d*$/, { message: 'Номер пацієнта: П- і цифри' })
  search!: string;
}

export class PatientOptionDto {
  @ApiProperty() code!: string;
  @ApiProperty({ description: 'досліджень у системі' }) studies!: number;
  @ApiPropertyOptional() lastStudyAt!: Date | null;
}

export class UploadWarningDto {
  @ApiProperty() code!: string;
  @ApiProperty() severity!: string;
  @ApiProperty() message!: string;
}

/**
 * Завантажений файл зі станом аналізу. Для лаборанта — лише стан і попередження про якість (без ризику, станів і
 * висновку); лікар бачить ще й ризик сортування.
 */
export class UploadDto {
  @ApiProperty() id!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ enum: ['dicom', 'jpeg', 'png'] }) kind!: string;
  @ApiProperty({ description: 'DICOM / JPEG / PNG' }) kindLabel!: string;
  @ApiProperty({ enum: ['desktop', 'mobile'] }) device!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() patientCode!: string;
  @ApiPropertyOptional() studyId!: string | null;
  @ApiPropertyOptional() numberLabel!: string | null;
  @ApiProperty({ enum: ['uploaded', 'analyzing', 'done', 'unreliable', 'failed', 'reviewed', 'error'] })
  stage!: string;
  @ApiProperty({ description: '«Завантажено», «Аналіз…», «Готово», «Ненадійний: …», «Помилка …»' })
  stageLabel!: string;
  @ApiPropertyOptional({
    description:
      'причина окремо від стану (ненадійний знімок, помилка завантаження) — для показу під номером',
  })
  stageReason!: string | null;
  @ApiProperty({ type: [UploadWarningDto], description: 'попередження про якість знімка' })
  warnings!: InputWarning[];
  @ApiPropertyOptional({ description: 'лише для лікаря' }) risk!: string | null;
  @ApiPropertyOptional({ description: 'лише для лікаря' }) riskLabel!: string | null;
  @ApiPropertyOptional() viewPosition!: string | null;
  @ApiProperty({ description: 'підпис проєкції: вибрана / з DICOM або «фронтальна (авто)» / «не визначена»' })
  viewLabel!: string;
  @ApiPropertyOptional() error!: string | null;
}

export class UploadItemResultDto {
  @ApiProperty({ description: 'номер файлу в запиті (0…)' }) index!: number;
  @ApiProperty() ok!: boolean;
  @ApiPropertyOptional({ type: UploadDto }) upload!: UploadDto | null;
  @ApiPropertyOptional() error!: string | null;
}

export class UploadResultDto {
  @ApiProperty({ type: [UploadItemResultDto] }) items!: UploadItemResultDto[];
}

export class UploadConfigDto {
  @ApiProperty({ description: 'адреса мобільної сторінки для QR-коду' }) mobileUrl!: string;
  @ApiProperty({ description: 'чи відкриється адреса з телефона (не localhost)' }) mobileReachable!: boolean;
  @ApiProperty({ description: 'HTTPS (без нього камера й вхід з телефона не працюють)' }) https!: boolean;
  @ApiProperty() maxUploadMb!: number;
  @ApiProperty({ enum: ['off', 'ai', 'confirmed'] }) resultsToPacs!: string;
}
