import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

import type { InputWarning } from '../common/types';

const empty = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export class UploadFormDto {
  @ApiPropertyOptional({
    description: 'Номер пацієнта в системі (П-0042) для повторного знімка; порожньо: новий',
  })
  @IsOptional()
  @Transform(empty)
  @IsString()
  @MaxLength(20)
  patientCode?: string;

  @ApiPropertyOptional({
    enum: ['auto', 'PA', 'AP'],
    description: 'Проєкція для JPEG / PNG (у DICOM береться з файлу)',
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
    description: 'Після 409 PATIENT_CONFLICT: file (пацієнт з DICOM) або selected (вибраний у формі)',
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
  @Matches(/^[\sПпPp№-]*\d*$/, { message: 'UPLOAD_BAD_PATIENT_CODE: patient number is P- and digits' })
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
  @ApiPropertyOptional({
    description:
      'причина ненадійності для рядка списку: code (попередження моделі), params (числа), message (текст моделі)',
  })
  stageReason!: { code: string; severity: string; params: Record<string, string>; message: string } | null;
  @ApiProperty({ type: [UploadWarningDto], description: 'попередження про якість знімка' })
  warnings!: InputWarning[];
  @ApiPropertyOptional({ description: 'лише для лікаря' }) risk!: string | null;
  @ApiPropertyOptional() viewPosition!: string | null;
  @ApiProperty({
    description:
      'код підпису проєкції (common/view.ts): PA / AP / LL… з DICOM або вибору, frontal_auto, unknown',
  })
  viewCode!: string;
  @ApiPropertyOptional({ description: 'помилка: code (UPLOAD_* / ANALYSIS_*) і detail (англійською)' })
  error!: { code: string; detail: string } | null;
}

export class UploadItemResultDto {
  @ApiProperty({ description: 'номер файлу в запиті (0…)' }) index!: number;
  @ApiProperty() ok!: boolean;
  @ApiPropertyOptional({ type: UploadDto }) upload!: UploadDto | null;
  @ApiPropertyOptional({ description: 'чому файл не прийнято: code (UPLOAD_*) і detail' })
  error!: { code: string; detail: string } | null;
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
