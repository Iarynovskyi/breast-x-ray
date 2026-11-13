import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles';
import { DemoTruthService } from './demo-truth.service';

/** Демо на NIH: перевірка рівнів моделі на мітках NIH (`pnpm demo:check`). Лише читання. */
@ApiTags('demo')
@Controller('demo')
export class DemoController {
  constructor(private readonly truth: DemoTruthService) {}

  @Roles('doctor', 'admin')
  @Get('nih-check')
  @ApiOperation({
    summary: 'Рівні моделі проти міток NIH по кожному дослідженню з файлу симулятора + підсумок (демо)',
  })
  check() {
    return this.truth.check();
  }
}
