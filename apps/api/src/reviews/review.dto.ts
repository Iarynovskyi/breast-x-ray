import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const CONCLUSION_MAX = 4000;
export const COMMENT_MAX = 500;

export class VerdictInputDto {
  @ApiProperty({ minimum: 0, maximum: 13, description: 'id стану (як у predictions)' })
  @IsInt()
  @Min(0)
  @Max(13)
  classId!: number;

  @ApiProperty({ enum: ['agree', 'disagree'], nullable: true, description: 'null: зняти оцінку' })
  @IsOptional()
  @IsIn(['agree', 'disagree', null])
  verdict!: 'agree' | 'disagree' | null;

  @ApiPropertyOptional({ description: 'коментар до «не згоден» (необов’язковий); для «згоден» ігнорується' })
  @IsOptional()
  @IsString()
  @MaxLength(COMMENT_MAX)
  comment?: string | null;
}

export class SaveReviewDto {
  @ApiPropertyOptional({ type: [VerdictInputDto], description: 'повний набір оцінок (замінює попередній)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(14)
  @ValidateNested({ each: true })
  @Type(() => VerdictInputDto)
  verdicts?: VerdictInputDto[];

  @ApiPropertyOptional({
    nullable: true,
    description: 'висновок лікаря; null: повернути шаблон (український висновок з результатів моделі)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(CONCLUSION_MAX)
  conclusion?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 13,
    description:
      'лише для підтвердження: стан для теплової карти в Secondary Capture для PACS; null: найімовірніший',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(13)
  pacsHeatmapClass?: number | null;
}

export class LockDto {
  @ApiProperty({
    enum: ['open', 'renew', 'takeover'],
    description:
      'open: лікар відкрив картку (журнал study_opened; бере «В роботі», якщо вільно); renew: продовжити своє ' +
      'блокування, поки картка відкрита; takeover: взяти дослідження на себе в іншого лікаря (журнал study_taken_over)',
  })
  @IsIn(['open', 'renew', 'takeover'])
  mode!: 'open' | 'renew' | 'takeover';
}

export class UnconfirmDto {
  @ApiProperty({
    minLength: 5,
    maxLength: 500,
    description: 'причина скасування (обов’язкова, у журнал дій)',
  })
  @IsString()
  @MinLength(5, { message: 'REVIEW_REASON_TOO_SHORT: give a reason (at least 5 characters)' })
  @MaxLength(500)
  reason!: string;
}

export class VerdictDto {
  @ApiProperty() classId!: number;
  @ApiProperty() className!: string;
  @ApiProperty({ enum: ['agree', 'disagree'] }) verdict!: 'agree' | 'disagree';
  @ApiPropertyOptional() comment!: string | null;
}

export class UserStampDto {
  @ApiProperty() login!: string;
  @ApiProperty() at!: Date;
}

export class LockStateDto {
  @ApiProperty() login!: string;
  @ApiProperty() until!: Date;
  @ApiProperty({ description: 'блокування поточного користувача' }) mine!: boolean;
}

export class ReviewStateDto {
  @ApiProperty() studyId!: string;
  @ApiProperty({ type: [VerdictDto] }) verdicts!: VerdictDto[];
  @ApiPropertyOptional({ description: 'висновок лікаря; null: ще не редагував' }) conclusion!: string | null;
  @ApiPropertyOptional({ description: 'шаблонний висновок мовою templateLang (початкове значення)' })
  conclusionTemplate!: string | null;
  @ApiProperty({ enum: ['en', 'uk'], description: 'мова шаблону: лікаря, який першим відкрив картку' })
  templateLang!: string;
  @ApiPropertyOptional({
    description: 'стан для теплової карти в PACS (вибір лікаря); null: найімовірніший',
  })
  pacsHeatmapClass!: number | null;
  @ApiPropertyOptional({ type: UserStampDto }) confirmed!: UserStampDto | null;
  @ApiPropertyOptional({ type: UserStampDto, description: 'останнє збереження чернетки' })
  updated!: UserStampDto | null;
  @ApiPropertyOptional({ type: LockStateDto, description: '«В роботі»: активне блокування' })
  lock!: LockStateDto | null;
  @ApiProperty({
    description: 'поточний лікар може редагувати й підтвердити (без блокування іншим, не підтверджено)',
  })
  editable!: boolean;
  @ApiPropertyOptional({
    enum: ['not_doctor', 'confirmed', 'analysis_running', 'locked'],
    description: 'чому редагування закрите (код; хто тримає блокування, видно в lock)',
  })
  readOnlyReason!: string | null;
  @ApiProperty({ description: 'поточний лікар може скасувати підтвердження' }) canUnconfirm!: boolean;
  @ApiPropertyOptional({ description: 'до коли автор може скасувати підтвердження (24 год)' })
  unconfirmUntil!: Date | null;
}
