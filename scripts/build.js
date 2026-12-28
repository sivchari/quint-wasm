const esbuild = require('esbuild')

esbuild.buildSync({
  entryPoints: ['src/main.js'],
  outfile: 'dist/quint.js',
  platform: 'browser',
  bundle: true,
  minify: true,
  alias: {
    'node:util': './src/util.js',
    fs: './src/files.js',
    tty: './src/no-terminal.js',
    readline: './src/no-terminal.js',
    path: 'path-browserify',
    os: 'os-browserify/browser',
  },
})
