// The two entry points of the app (Nest CLI's webpack config, `webpackConfigPath` of nest-cli.json): `dist/main.js`, the
// agent, and `dist/main.mock.js`, the mock agent (#441). Every build makes both, `nest start` included; the options of
// the Nest CLI (ts-loader, the tsconfig paths of `../Shared`, npm packages external) stay as they are.
const { join } = require('node:path')

module.exports = (options) => ({
    ...options,
    entry: {
        main: join(__dirname, 'src/main.ts'),
        'main.mock': join(__dirname, 'src/main.mock.ts'),
    },
    output: {
        ...options.output,
        filename: '[name].js',
    },
})
