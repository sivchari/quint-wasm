const esbuild = require('esbuild')

esbuild.build({
  entryPoints: ['src/main.js'],
  outfile: 'dist/quint.js',
  platform: 'browser',
  bundle: true,
  minify: true,
  plugins: [{
    name: 'wasi',
    setup(build) {
      // cliCommands also imports verification, subprocess and terminal code.
      // Only use the in-process compiler. These paths cannot run under WASI.
      build.onResolve({ filter: /^\.\/(verify|veil|repl|rust\/commandWrapper|rust\/invariantsReporter|apalache)$/ }, args => {
        if (args.resolveDir.endsWith('/quint/dist/src')) return { path: require.resolve('../src/no-terminal') }
      })
    },
  }],
  alias: {
    'node:util': './src/util.js',
    fs: './src/files.js',
    tty: './src/no-terminal.js',
    readline: './src/no-terminal.js',
    'stream/promises': './src/no-terminal.js',
    stream: './src/no-terminal.js',
    buffer: './src/no-terminal.js',
    path: 'path-browserify',
    os: 'os-browserify/browser',
  },
}).catch(() => { process.exitCode = 1 })
