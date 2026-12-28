import tseslint from 'typescript-eslint';

/** Which internal packages each package may import. Keeps the layering honest. */
const allowed = {
  config: [],
  core: [],
  crypto: [],
  db: ['config', 'core'],
  http: ['core'],
  integrations: ['core'],
  engine: ['core', 'crypto', 'db', 'integrations'],
};

const internal = Object.keys(allowed);

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**', 'apps/api/**', 'apps/web/**', 'packages/db/migrations/**'] },
  ...tseslint.configs.recommended,
  ...internal.map((name) => ({
    files: [`packages/${name}/**/*.ts`],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: internal
          .filter((other) => other !== name && !allowed[name].includes(other))
          .map((other) => ({
            regex: `^@app/${other}(/|$)`,
            message: `@app/${name} may not depend on @app/${other}.`,
          })),
      }],
    },
  })),
);
