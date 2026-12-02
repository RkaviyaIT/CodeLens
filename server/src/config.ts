import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

export interface AppConfig {
  port: number;
  nodeEnv: string;
  dataDir: string;
  corsOrigin: string;
  maxUploadBytes: number;
  maxUncompressedBytes: number;
  maxFilesPerRepo: number;
  maxFileBytes: number;
  gitCloneTimeoutMs: number;
  allowPrivateGitHosts: boolean;
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  llmTimeoutMs: number;
}

const dataDir = path.resolve(
  process.cwd(),
  process.env.CODELENS_DATA_DIR || './data'
);

export const config: AppConfig = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  dataDir,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024,
  maxUncompressedBytes: Number(process.env.MAX_UNCOMPRESSED_MB || 150) * 1024 * 1024,
  maxFilesPerRepo: Number(process.env.MAX_FILES_PER_REPO || 3000),
  maxFileBytes: Number(process.env.MAX_FILE_BYTES || 1048576),
  gitCloneTimeoutMs: Number(process.env.GIT_CLONE_TIMEOUT_MS || 60000),
  allowPrivateGitHosts: process.env.ALLOW_PRIVATE_GIT_HOSTS === 'true',
  llmApiKey: (process.env.LLM_API_KEY || '').trim(),
  llmBaseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  llmModel: (process.env.LLM_MODEL || 'gpt-4o-mini').trim(),
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS || 25000),
};
