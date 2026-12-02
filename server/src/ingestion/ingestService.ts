import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import { config } from '../config.js';
import {
  assertPathInsideRoot,
  normalizeRepoRelPath,
  shouldIgnoreRelPath,
  validateGitRepoUrl,
} from '../security/validators.js';

const execFileAsync = promisify(execFile);

export interface IngestionResult {
  workspacePath: string;
  fileCount: number;
  skippedCount: number;
  repoName?: string;
}

function isLikelyTextBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return false;
  }
  return true;
}

function stripCommonTopDir(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const firstSegments = new Set<string>();
  for (const p of paths) {
    const norm = normalizeRepoRelPath(p);
    const slashIdx = norm.indexOf('/');
    if (slashIdx <= 0) return null;
    const seg = norm.slice(0, slashIdx);
    if (seg === '.' || seg === '..') return null;
    firstSegments.add(seg);
    if (firstSegments.size > 1) return null;
  }
  return Array.from(firstSegments)[0] || null;
}

export async function ingestZipBuffer(
  repoId: string,
  zipBuffer: Buffer
): Promise<IngestionResult> {
  if (zipBuffer.length > config.maxUploadBytes) {
    throw new Error(`ZIP archive exceeds limit of ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB`);
  }

  const workspacePath = path.join(config.dataDir, 'repos', repoId, 'workspace');
  fs.mkdirSync(workspacePath, { recursive: true });

  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();

  const fileEntries = entries.filter((e) => !e.isDirectory);
  const rawNames = fileEntries.map((e) => normalizeRepoRelPath(e.entryName));
  const commonPrefix = stripCommonTopDir(rawNames);

  let totalUncompressed = 0;
  let fileCount = 0;
  let skippedCount = 0;

  for (const entry of fileEntries) {
    // Reject symlinks in ZIP external attributes (POSIX mode 0120000)
    const unixMode = (entry.header.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      skippedCount++;
      continue;
    }

    let relName = normalizeRepoRelPath(entry.entryName);
    const segments = relName.split('/');
    if (segments.includes('..') || path.isAbsolute(entry.entryName) || /^[a-zA-Z]:/.test(entry.entryName)) {
      throw new Error(`Zip-slip path traversal detected in entry: ${entry.entryName}`);
    }

    if (commonPrefix && relName.startsWith(`${commonPrefix}/`)) {
      relName = relName.slice(commonPrefix.length + 1);
    }

    if (!relName || shouldIgnoreRelPath(relName)) {
      skippedCount++;
      continue;
    }

    const declaredSize = entry.header.size;
    if (declaredSize > config.maxFileBytes) {
      skippedCount++;
      continue;
    }

    totalUncompressed += Math.max(0, declaredSize);
    if (totalUncompressed > config.maxUncompressedBytes) {
      throw new Error(
        `Archive uncompressed size exceeds limit of ${Math.round(config.maxUncompressedBytes / (1024 * 1024))} MB`
      );
    }

    const data = entry.getData();
    if (data.length > config.maxFileBytes || !isLikelyTextBuffer(data)) {
      skippedCount++;
      continue;
    }

    if (fileCount >= config.maxFilesPerRepo) {
      throw new Error(`Repository exceeds max file limit of ${config.maxFilesPerRepo}`);
    }

    const destPath = assertPathInsideRoot(workspacePath, relName);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, data);
    fileCount++;
  }

  if (fileCount === 0) {
    throw new Error('No analyzable source files found in ZIP archive');
  }

  return { workspacePath, fileCount, skippedCount };
}

function pruneAndCountWorkspace(dir: string, rootDir: string): { fileCount: number; skippedCount: number } {
  let fileCount = 0;
  let skippedCount = 0;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = normalizeRepoRelPath(path.relative(rootDir, fullPath));

    if (entry.isSymbolicLink()) {
      fs.rmSync(fullPath, { recursive: true, force: true });
      skippedCount++;
      continue;
    }

    if (entry.isDirectory()) {
      if (shouldIgnoreRelPath(`${relPath}/placeholder`)) {
        fs.rmSync(fullPath, { recursive: true, force: true });
        skippedCount++;
      } else {
        const sub = pruneAndCountWorkspace(fullPath, rootDir);
        fileCount += sub.fileCount;
        skippedCount += sub.skippedCount;
      }
      continue;
    }

    if (shouldIgnoreRelPath(relPath)) {
      fs.rmSync(fullPath, { force: true });
      skippedCount++;
      continue;
    }

    const stat = fs.statSync(fullPath);
    if (stat.size > config.maxFileBytes) {
      fs.rmSync(fullPath, { force: true });
      skippedCount++;
      continue;
    }

    const head = Buffer.alloc(Math.min(stat.size, 4096));
    const fd = fs.openSync(fullPath, 'r');
    try {
      fs.readSync(fd, head, 0, head.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (!isLikelyTextBuffer(head)) {
      fs.rmSync(fullPath, { force: true });
      skippedCount++;
      continue;
    }

    fileCount++;
    if (fileCount > config.maxFilesPerRepo) {
      throw new Error(`Repository exceeds max file limit of ${config.maxFilesPerRepo}`);
    }
  }

  return { fileCount, skippedCount };
}

export async function ingestGitRepo(
  repoId: string,
  rawUrl: string
): Promise<IngestionResult> {
  const { safeUrl, repoName } = await validateGitRepoUrl(rawUrl, config.allowPrivateGitHosts);

  const repoBaseDir = path.join(config.dataDir, 'repos', repoId);
  const workspacePath = path.join(repoBaseDir, 'workspace');
  fs.mkdirSync(repoBaseDir, { recursive: true });
  if (fs.existsSync(workspacePath)) {
    fs.rmSync(workspacePath, { recursive: true, force: true });
  }

  try {
    await execFileAsync(
      'git',
      [
        'clone',
        '--depth',
        '1',
        '--single-branch',
        '--no-tags',
        '-c',
        'core.symlinks=false',
        '-c',
        'protocol.file.allow=never',
        safeUrl,
        workspacePath,
      ],
      {
        timeout: config.gitCloneTimeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
        },
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Git clone failed: ${message}`);
  }

  // Remove .git directory immediately so cloned hooks/objects are not retained
  const gitMetaDir = path.join(workspacePath, '.git');
  if (fs.existsSync(gitMetaDir)) {
    fs.rmSync(gitMetaDir, { recursive: true, force: true });
  }

  const { fileCount, skippedCount } = pruneAndCountWorkspace(workspacePath, workspacePath);
  if (fileCount === 0) {
    throw new Error('Cloned repository contains no analyzable source files');
  }

  return { workspacePath, fileCount, skippedCount, repoName };
}

export async function ingestLocalDirectory(
  repoId: string,
  sourceDir: string
): Promise<IngestionResult> {
  const resolvedSource = path.resolve(sourceDir);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Sample repository directory not found: ${resolvedSource}`);
  }

  const workspacePath = path.join(config.dataDir, 'repos', repoId, 'workspace');
  fs.mkdirSync(path.dirname(workspacePath), { recursive: true });
  if (fs.existsSync(workspacePath)) {
    fs.rmSync(workspacePath, { recursive: true, force: true });
  }

  fs.cpSync(resolvedSource, workspacePath, { recursive: true });
  const { fileCount, skippedCount } = pruneAndCountWorkspace(workspacePath, workspacePath);
  if (fileCount === 0) {
    throw new Error('Sample directory contains no analyzable source files');
  }
  return { workspacePath, fileCount, skippedCount };
}
