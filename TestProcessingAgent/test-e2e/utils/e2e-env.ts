import { resolve } from 'node:path'

import { config as loadEnv } from 'dotenv'


// Runs before every spec file (vitest `setupFiles`). dotenv never overrides a variable that is already set, so the
// precedence is: the process environment (CI, a one-off override) > .env.test.local (git-ignored) > .env.test.
process.env.NODE_ENV = 'test'
loadEnv({ path: resolve(__dirname, '../../.env.test.local') })
loadEnv({ path: resolve(__dirname, '../../.env.test') })
