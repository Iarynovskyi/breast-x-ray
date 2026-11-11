import { disableAccounts } from './stack';

/** Тестові облікові записи після прогону вимикаються (паролі й так випадкові й ніде не зберігаються). */
export default function globalTeardown(): void {
  if (process.env.E2E_KEEP_ACCOUNTS !== '1') disableAccounts();
}
