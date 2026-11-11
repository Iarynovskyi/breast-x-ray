// e2e: справжні PostgreSQL (окрема БД mediscan_test) і Redis (db 15) з docker compose, моки Orthanc і inference.
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testRegex: '.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': 'ts-jest' },
  moduleFileExtensions: ['ts', 'js', 'json'],
  testEnvironment: 'node',
  globalSetup: '<rootDir>/global-setup.ts',
  testTimeout: 60000,
};
