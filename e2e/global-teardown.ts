import { disableAccounts } from './stack';

export default function globalTeardown(): void {
  if (process.env.E2E_KEEP_ACCOUNTS !== '1') disableAccounts();
}
