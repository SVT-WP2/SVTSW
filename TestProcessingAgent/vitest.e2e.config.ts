import { resolve } from 'node:path'

import { defineConfig } from 'vitest/config'

import { appRoot, swcDecoratorsPlugin, tsconfigAliases } from './vitest.shared'


/**
 * The specs of svt-test-processing-agent that need a broker (`test-e2e/**\/*.e2e-spec.ts`): they boot the real NestJS
 * application against the Kafka broker of `.env.test` (`localhost:9185`, the broker of `Dev/docker-compose.e2e.yml`
 * and of CI). One broker: the spec files run one after the other.
 */
export default defineConfig({
    plugins: [swcDecoratorsPlugin()],
    resolve: {
        alias: tsconfigAliases,
    },
    cacheDir: resolve(appRoot, 'node_modules/.vite/e2e'),
    test: {
        root: appRoot,
        environment: 'node',
        globals: true,
        include: ['test-e2e/**/*.e2e-spec.ts'],
        setupFiles: ['./test-e2e/utils/e2e-env.ts'],
        fileParallelism: false,
        testTimeout: 60000,
        hookTimeout: 120000,
        reporters: ['default'],
    },
})
