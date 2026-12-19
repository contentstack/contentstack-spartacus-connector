import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VB_EmptyBlockParentClass } from './empty-block-parent-class';

describe('VB_EmptyBlockParentClass', () => {
  it("matches the Live Preview SDK's own constant", () => {
    // The SDK ships ESM only, which this test setup can't import, so read its
    // published entry point instead.
    const packageDir = dirname(require.resolve('@contentstack/live-preview-utils/package.json'));
    const entry = readFileSync(join(packageDir, 'dist/modern/index.js'), 'utf8');
    const value = /VB_EmptyBlockParentClass\s*=\s*"([^"]+)"/.exec(entry)?.[1];
    expect(value).toBe(VB_EmptyBlockParentClass);
  });
});
