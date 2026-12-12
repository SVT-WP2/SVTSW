import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

import { appRoot, swcDecoratorsPlugin, tsconfigAliases } from './vitest.shared'


/**
 * Unit tests of svt-test-processing-agent (`src/**\/*.spec.ts`) and of the scripts of a person (`scripts/**\/*.spec.mjs`, plain
 * Node like the scripts): Node environment, no broker, the aliases of `tsconfig.json` and the swc transform of
 * `vitest.shared.ts`. The specs that need a broker have their own config.
 */
export default defineConfig({
    plugins: [swcDecoratorsPlugin()],
    resolve: {
        alias: tsconfigAliases,
    },
    cacheDir: resolve(appRoot, 'node_modules/.vite/unit'),
    test: {
        root: appRoot,
        environment: 'node',
        globals: true,
        include: ['src/**/*.spec.ts', 'scripts/**/*.spec.mjs'],
        // Tests always run in UTC so date-sensitive assertions are stable (as in the UI workspace config).
        env: { TZ: 'UTC' },
        reporters: ['default'],
    },
})
