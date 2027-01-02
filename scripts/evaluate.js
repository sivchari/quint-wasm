// Invoke the standalone Rust evaluator with one request on stdin.
const { WASI } = require('node:wasi')
const { readFileSync } = require('node:fs')
const args = ['evaluator', process.argv[2]]
const wasi = new WASI({ version: 'preview1', args })
const wasm = new WebAssembly.Module(readFileSync('dist/evaluator.wasm'))
process.exitCode = wasi.start(new WebAssembly.Instance(wasm, wasi.getImportObject()))
