import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.venv',
  'venv',
  'env',
  'vendor',
  'bin',
  'obj',
]);

const BINARY_OR_IGNORED_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.bmp',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.jar', '.war',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.pyo',
  '.class', '.o', '.a', '.lib', '.mp3', '.mp4', '.wav', '.avi',
  '.sqlite', '.db', '.lock',
]);

const IGNORED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'Cargo.lock',
  'composer.lock',
  '.DS_Store',
  'Thumbs.db',
]);

export function assertPathInsideRoot(rootDir: string, targetPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    return resolvedTarget;
  }
  throw new Error(`Path traversal blocked: "${targetPath}" escapes workspace root`);
}

export function normalizeRepoRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function shouldIgnoreRelPath(relPath: string): boolean {
  const normalized = normalizeRepoRelPath(relPath);
  if (!normalized) return true;
  const parts = normalized.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (IGNORED_DIRS.has(parts[i])) return true;
  }
  const filename = parts[parts.length - 1];
  if (!filename || IGNORED_DIRS.has(filename) || IGNORED_FILENAMES.has(filename)) {
    return true;
  }
  if (filename.endsWith('.min.js') || filename.endsWith('.min.css') || filename.endsWith('.map')) {
    return true;
  }
  const ext = path.extname(filename).toLowerCase();
  if (BINARY_OR_IGNORED_EXTS.has(ext)) {
    return true;
  }
  return false;
}

export function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'typescript';
    case '.tsx':
      return 'tsx';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.jsx':
      return 'jsx';
    case '.py':
      return 'python';
    case '.java':
      return 'java';
    case '.go':
      return 'go';
    case '.rb':
      return 'ruby';
    case '.rs':
      return 'rust';
    case '.c':
    case '.h':
      return 'c';
    case '.cpp':
    case '.cc':
    case '.hpp':
      return 'cpp';
    case '.cs':
      return 'csharp';
    case '.php':
      return 'php';
    case '.sql':
      return 'sql';
    case '.json':
      return 'json';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.md':
      return 'markdown';
    case '.html':
    case '.htm':
      return 'html';
    case '.css':
    case '.scss':
      return 'css';
    default:
      return 'text';
  }
}

export function isCodeLanguage(lang: string): boolean {
  return [
    'typescript',
    'tsx',
    'javascript',
    'jsx',
    'python',
    'java',
    'go',
    'ruby',
    'rust',
    'c',
    'cpp',
    'csharp',
    'php',
  ].includes(lang);
}

export function isTestFilePath(relPath: string): boolean {
  const norm = normalizeRepoRelPath(relPath).toLowerCase();
  return (
    norm.includes('/test/') ||
    norm.includes('/tests/') ||
    norm.includes('/__tests__/') ||
    norm.startsWith('test/') ||
    norm.startsWith('tests/') ||
    /\.(test|spec)\.[a-z0-9]+$/.test(norm) ||
    /(^|\/)test_[^/]+\.py$/.test(norm) ||
    /_test\.(py|go|ts|js)$/.test(norm)
  );
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe80')) return true; // link-local
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

export async function validateGitRepoUrl(
  rawUrl: string,
  allowPrivateHosts = false
): Promise<{ safeUrl: string; repoName: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new Error('Invalid repository URL');
  }
  // Reject git ext:: or ssh shorthand like git@github.com:...
  if (/^ext::/i.test(trimmed) || trimmed.includes('\0') || /\s/.test(trimmed)) {
    throw new Error('Unsupported or unsafe Git URL format');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Repository URL must be a valid https:// or http:// URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported Git protocol "${parsed.protocol}". Only https:// and http:// are allowed.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in Git URLs are not allowed');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!allowPrivateHosts) {
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      throw new Error('Local/internal Git hosts are blocked by SSRF policy');
    }
    if (net.isIP(hostname) && isPrivateIp(hostname)) {
      throw new Error('Private IP Git hosts are blocked by SSRF policy');
    }
    if (!net.isIP(hostname)) {
      let resolved: Array<{ address: string }>;
      try {
        resolved = await dns.lookup(hostname, { all: true });
      } catch {
        throw new Error(`Could not resolve Git host "${hostname}"`);
      }
      if (!resolved.length || resolved.some((r) => isPrivateIp(r.address))) {
        throw new Error(`Git host "${hostname}" resolved to a private/blocked IP address`);
      }
    }
  }

  const pathParts = parsed.pathname.replace(/\.git$/i, '').split('/').filter(Boolean);
  if (pathParts.length < 2) {
    throw new Error('Git URL must include owner and repository name (e.g. https://github.com/owner/repo)');
  }
  const repoName = pathParts.slice(-2).join('/');
  return { safeUrl: parsed.toString(), repoName };
}
