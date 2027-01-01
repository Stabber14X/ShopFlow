import type { Config } from 'jest';
import baseConfig from './jest.config';

const config: Config = {
  ...baseConfig,
  testRegex: 'test/integration/.*\\.spec\\.ts$',
  testTimeout: 30_000,
};

export default config;
