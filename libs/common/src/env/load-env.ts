import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';

/**
 * Loads environment variables for a given service.
 * Priority: existing process.env > apps/<service>/.env > root .env
 */
export function loadServiceEnv(serviceName: string): void {
  const cwd = process.cwd();
  const serviceEnvPath = path.join(cwd, 'apps', serviceName, '.env');
  const rootEnvPath = path.join(cwd, '.env');

  if (fs.existsSync(serviceEnvPath)) {
    dotenv.config({ path: serviceEnvPath, override: false });
  }
  if (fs.existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath, override: false });
  }
}

export function getServicePort(envKey: string, defaultPort: number): number {
  const raw = process.env.PORT || process.env[envKey];
  if (!raw) return defaultPort;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? defaultPort : parsed;
}

export function getJwtSecret(): string {
  return process.env.JWT_SECRET || 'dev-secret-change-in-production';
}
