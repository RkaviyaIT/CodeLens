import { describe, expect, it } from 'vitest';
import { api } from './api/client';

describe('CodeLens Client API Wrapper', () => {
  it('exposes all required endpoint methods', () => {
    expect(typeof api.getHealth).toBe('function');
    expect(typeof api.ingestZip).toBe('function');
    expect(typeof api.ingestGit).toBe('function');
    expect(typeof api.ingestSample).toBe('function');
    expect(typeof api.runImpact).toBe('function');
    expect(typeof api.exportImpactMarkdown).toBe('function');
    expect(typeof api.askQuestion).toBe('function');
    expect(typeof api.getDocs).toBe('function');
  });
});
