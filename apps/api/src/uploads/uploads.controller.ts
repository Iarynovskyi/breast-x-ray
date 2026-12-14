import {
  type ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  Headers,
  HttpException,
  Inject,
  Injectable,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
  UploadedFiles,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentSession } from '../auth/http';
import { Roles } from '../auth/roles';
import type { Session } from '../auth/session.store';
import { APP_CONFIG, type AppConfig } from '../config/config';
import {
  PatientOptionDto,
  PatientsQueryDto,
  UploadConfigDto,
  UploadDto,
  UploadFormDto,
  UploadResultDto,
  UploadsQueryDto,
} from './upload.dto';
import { MAX_FILES, type UploadedFileLike, UploadsService } from './uploads.service';
import { apiError } from '../common/api-error';

const ip = (req: Request) => req.ip ?? null;

@Injectable()
@Catch(HttpException)
export class UploadErrorsFilter implements ExceptionFilter {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  catch(e: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const raw = e.getResponse();
    const msg = typeof raw === 'object' && raw ? (raw as { message?: unknown }).message : raw;
    let body = typeof raw === 'object' ? raw : { statusCode: e.getStatus(), message: raw };
    if (e instanceof PayloadTooLargeException) {
      body = {
        statusCode: 413,
        code: 'FILE_TOO_LARGE',
        message: `The file is larger than ${this.config.MAX_UPLOAD_MB} MB. Reduce its size or compress the image.`,
        params: { max: this.config.MAX_UPLOAD_MB },
      };
    } else if (msg === 'Too many files') {
      body = {
        statusCode: 400,
        code: 'UPLOAD_TOO_MANY_FILES',
        message: `At most ${MAX_FILES} files at once`,
        params: { max: MAX_FILES },
      };
    } else if (typeof msg === 'string' && /^Unexpected field/.test(msg)) {
      body = { statusCode: 400, code: 'UPLOAD_BAD_FIELD', message: 'Files are sent in the field "files"' };
    }
    res.status(e.getStatus()).json(body);
  }
}

function sendPng(res: Response, img: { etag: string; body: Buffer }, inm: string | undefined): void {
  res.setHeader('ETag', img.etag);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (inm === img.etag) {
    res.status(304).end();
    return;
  }
  res.type('image/png').send(img.body);
}

@ApiTags('uploads')
@Roles('technician', 'doctor')
@Controller()
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Get('uploads/config')
  @ApiOperation({ summary: 'Адреса мобільної сторінки (QR), ліміт розміру, режим RESULTS_TO_PACS' })
  @ApiOkResponse({ type: UploadConfigDto })
  uploadConfig(): UploadConfigDto {
    return this.uploads.config_();
  }

  @Get('patients')
  @ApiOperation({ summary: 'Автодоповнення номера пацієнта (П-…): лише внутрішні номери, до 10' })
  @ApiOkResponse({ type: [PatientOptionDto] })
  patients(@Query() q: PatientsQueryDto): Promise<PatientOptionDto[]> {
    return this.uploads.patients(q.search);
  }

  @Get('uploads')
  @ApiOperation({ summary: 'Мої завантаження (новіші спершу) зі станом аналізу' })
  @ApiOkResponse({ type: [UploadDto] })
  mine(@Query() q: UploadsQueryDto, @CurrentSession() s: Session): Promise<UploadDto[]> {
    return this.uploads.mine(s, q);
  }

  @Post('uploads')
  @UseFilters(UploadErrorsFilter)
  @UseInterceptors(FilesInterceptor('files', MAX_FILES))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
        patientCode: { type: 'string' },
        view: { type: 'string', enum: ['auto', 'PA', 'AP'] },
        device: { type: 'string', enum: ['desktop', 'mobile'] },
        patientChoice: { type: 'string', enum: ['file', 'selected'] },
      },
    },
  })
  @ApiOperation({
    summary: 'Завантажити знімки (DICOM / JPEG / PNG, тип визначається за вмістом)',
    description:
      '409 PATIENT_CONFLICT: у DICOM інший пацієнт, ніж вибраний: повторіть з patientChoice. 413: файл завеликий.',
  })
  @ApiOkResponse({ type: UploadResultDto })
  upload(
    @UploadedFiles() files: UploadedFileLike[] | undefined,
    @Body() form: UploadFormDto,
    @CurrentSession() s: Session,
    @Req() req: Request,
  ): Promise<UploadResultDto> {
    if (!files?.length)
      throw new BadRequestException(apiError('UPLOAD_NO_FILES', 'Add at least one file (field files)'));
    return this.uploads.upload(files, form, s, ip(req));
  }

  @Get('uploads/:id')
  @ApiOperation({ summary: 'Своє завантаження (лікар бачить будь-яке)' })
  @ApiOkResponse({ type: UploadDto })
  one(@Param('id', ParseUUIDPipe) id: string, @CurrentSession() s: Session): Promise<UploadDto> {
    return this.uploads.dto(id, s);
  }

  @Get('uploads/:id/image')
  @ApiOperation({ summary: 'PNG свого завантаженого знімка без результатів моделі й теплової карти' })
  @ApiProduces('image/png')
  async image(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentSession() s: Session,
    @Headers('if-none-match') inm: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    sendPng(res, await this.uploads.image(id, s), inm);
  }
}
