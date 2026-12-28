const { WASI } = require('node:wasi')
const { readFileSync } = require('node:fs')

const wasi = new WASI({ version: 'preview1' })
const moduleBytes = readFileSync('dist/quint.wasm')
const wasm = new WebAssembly.Module(moduleBytes)
wasi.start(new WebAssembly.Instance(wasm, wasi.getImportObject()))
