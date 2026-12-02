import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { ingestZipBuffer } from '../ingestion/ingestService.js';
import { assertPathInsideRoot, validateGitRepoUrl } from '../security/validators.js';

describe('Security Controls', () => {
  it('blocks path traversal attempts', () => {
    const root = '/tmp/codelens-workspace';
    expect(() => assertPathInsideRoot(root, '../../etc/passwd')).toThrow(/Path traversal/);
    expect(() => assertPathInsideRoot(root, '../secret.env')).toThrow(/Path traversal/);
    expect(assertPathInsideRoot(root, 'src/index.ts')).toContain('src');
  });

  it('blocks SSRF and unsafe Git URL schemes', async () => {
    await expect(validateGitRepoUrl('file:///etc/passwd')).rejects.toThrow(/Unsupported Git protocol/);
    await expect(validateGitRepoUrl('ext::sh -c id')).rejects.toThrow(/Unsupported or unsafe/);
    await expect(validateGitRepoUrl('https://user:pass@github.com/a/b')).rejects.toThrow(/credentials/);
    await expect(validateGitRepoUrl('http://localhost/repo/test')).rejects.toThrow(/SSRF/);
    await expect(validateGitRepoUrl('http://127.0.0.1/repo/test')).rejects.toThrow(/SSRF/);
    await expect(validateGitRepoUrl('http://192.168.1.10/repo/test')).rejects.toThrow(/SSRF/);

    const ok = await validateGitRepoUrl('https://192.168.1.10/owner/repo.git', true);
    expect(ok.repoName).toBe('owner/repo');
  });

  it('rejects zip-slip traversal entries inside uploaded ZIP archives', async () => {
    const zip = new AdmZip();
    const placeholder = 'aaaaaaaaaaaaaaaaa.txt'; // 21 bytes
    const traversal = '../../../evil_pwn.txt'; // 21 bytes (keeps ZIP CEN offsets valid)
    zip.addFile(placeholder, Buffer.from('pwned'));
    const rawBuf = zip.toBuffer();
    const maliciousBuf = Buffer.from(
      rawBuf.toString('latin1').replaceAll(placeholder, traversal),
      'latin1'
    );
    await expect(ingestZipBuffer('test-zip-slip', maliciousBuf)).rejects.toThrow(/Zip-slip/);
  });
});
