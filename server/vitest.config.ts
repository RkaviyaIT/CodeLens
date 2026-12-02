import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      name: 'node-sqlite-external',
      resolveId(id) {
        if (id === 'node:sqlite') {
          return { id: 'node:sqlite', external: true };
        }
        return null;
      },
    },
  ],
  test: {
    environment: 'node',
  },
});
