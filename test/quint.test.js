const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

function run(request) {
  const [program, ...args] = process.env.QUINT_RUNNER
    ? [process.env.QUINT_RUNNER]
    : [process.execPath, '--disable-warning=ExperimentalWarning', 'scripts/run.js']
  return JSON.parse(execFileSync(program, args, { input: JSON.stringify(request) }))
}

const counter = `module counter {
  var n: int
  action init = n' = 9007199254740992
  action step = n' = n + 1
  invariant positive = n > 0
}`
const pick = `module pick {
  var n: int
  action init = n' = 0
  action add(amount: int): bool = n' = n + amount
  action step = { nondet amount = Set(1, 2, 3).oneOf() add(amount) }
  invariant zero = n == 0
}`

for (const [name, source, status] of [['counter', counter, 'ok'], ['pick', pick, 'violation']]) {
  test(name + ' matches the official TypeScript simulator', t => {
    const dir = mkdtempSync(join(tmpdir(), 'quint-wasm-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, name + '.qnt')
    const output = join(dir, 'trace.json')
    writeFileSync(file, source)
    const cli = spawnSync('node_modules/.bin/quint', [
      'run', file, '--backend=typescript', '--mbt', '--seed=42',
      '--max-steps=3', '--max-samples=1', '--out-itf=' + output,
    ], { encoding: 'utf8' })
    assert.equal(cli.status, status === 'ok' ? 0 : 1, cli.stderr)
    const expected = JSON.parse(readFileSync(output))
    const actual = run({ source, maxSteps: 3 })
    assert.equal(actual.status, status)
    assert.equal(actual.status, expected['#meta'].status)
    assert.deepEqual(actual.traces[0].vars, expected.vars)
    assert.deepEqual(actual.traces[0].states, expected.states)
  })
}

test('parse and typecheck are independent of simulation', () => {
  const parsed = run({ source: counter, operation: 'parse' })
  assert.equal(parsed.ir[0].name, 'counter')
  const checked = run({ source: counter, operation: 'typecheck' })
  assert.ok(Object.keys(checked.types).length > 0)
  assert.equal(run({ source: 'module bad {' }).stage, 'parse')
  assert.equal(run({ source: counter.replace('9007199254740992', 'true') }).stage, 'typecheck')
})

test('resolve imports from the request, including long UTF-8 sources', () => {
  const source = '// ' + '例'.repeat(25000) + '\nmodule demo { import lib.* from "./lib" val y = x + 1 }'
  const result = run({ operation: 'typecheck', source, main: 'demo', files: {
    'lib.qnt': 'module lib { pure val x = 1 }',
  } })
  assert.equal(result.status, 'ok', JSON.stringify(result.errors))
})

test('retain multiple traces', () => {
  const result = run({ source: counter, maxSteps: 2, maxSamples: 4, nTraces: 2 })
  assert.equal(result.samples, 4)
  assert.equal(result.traces.length, 2)
})
