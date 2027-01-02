// Host adapter for the same external printer as quint compile --target=tlaplus.
const { readFileSync, writeFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { parseServerEndpoint, connect, DEFAULT_APALACHE_VERSION_TAG } = require('@informalsystems/quint/dist/src/apalache')

function request(input) {
  const output = execFileSync(process.execPath, ['--no-warnings', 'scripts/run.js'], {
    input: JSON.stringify(input), maxBuffer: 128 * 1024 * 1024,
  })
  const result = JSON.parse(output)
  if (result.status === 'error') throw Error(JSON.stringify(result.errors))
  return result
}

async function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  const { apalache } = request({ ...input, operation: 'compile', target: 'tlaplus' })
  if (!apalache) throw Error('Missing compiler output')
  const endpoint = parseServerEndpoint(process.argv[2] ?? 'localhost:8822')
  if (endpoint.isLeft()) throw Error(endpoint.value)
  // Quint writes distribution download progress to stdout. Keep stdout for TLA+.
  process.stdout.write = process.stderr.write.bind(process.stderr)
  const connection = await connect(endpoint.value, DEFAULT_APALACHE_VERSION_TAG, 0)
  if (connection.isLeft()) throw Error(connection.value.explanation)
  const response = await connection.value.tla({ source: { kind: 'string', format: 'qnt', content: apalache } })
  if (response.isLeft()) throw Error(response.value.explanation)
  writeFileSync(1, request({ operation: 'postprocessTlaplus', tla: response.value }).tla)
}
// Trigger the official connection's shutdown hook for a locally started server.
main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
