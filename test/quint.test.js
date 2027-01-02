const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

function run(request) {
  const args = ['--disable-warning=ExperimentalWarning', 'scripts/run.js']
  return JSON.parse(execFileSync(process.execPath, args, { input: JSON.stringify(request) }))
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

test('stateful evaluation, compilation and docs in one instance', () => {
  const source = 'module demo {\n/// Starting value\npure val start = 2\nvar n: int\naction init = n\' = start\naction step = n\' = n + 1\n}'
  const batch = run({ source, requests: [
    { operation: 'parse', sourceMap: true }, { operation: 'typecheck' },
    { operation: 'docs' }, { operation: 'compile' },
    { operation: 'evaluate', expression: 'start * 3' },
    { operation: 'repl', inputs: ['init', 'step', 'val x = n * 2', 'x'] },
  ] })
  assert.equal(batch.status, 'ok', JSON.stringify(batch.errors))
  const [parsed, checked, docs, compiled, evaluated, repl] = batch.results
  assert.ok(Object.keys(parsed.sourceMap).length)
  assert.ok(Object.keys(checked.effects).length)
  assert.match(docs.docs.demo.start.documentation, /Starting value/)
  assert.ok(compiled.ir[0].declarations.some(d => d.name === 'q::step'))
  assert.equal(evaluated.value.value, '6')
  assert.equal(repl.values.at(-1).value, '6')
})

test('test selection, observations and explicit actions', () => {
  const source = 'module demo { var n: int action begin = n\' = 0 action tick = n\' = n + 1 val reached = n == 2 run okTest = begin.then(tick) }'
  const result = run({ source, operation: 'test' })
  assert.deepEqual(result.passed, ['okTest'], JSON.stringify(result.errors))
  const observed = run({ source, init: 'begin', step: 'tick', observation: ['reached'] })
  assert.equal(observed.status, 'observed', JSON.stringify(observed.errors))
  assert.equal(observed.traces[0].states.length, 3)
})

test('Rust WASI preserves signed integers, heap integers and the seed', () => {
  const source = "module demo { var n: int action init = n' = -1 action step = n' = n + 9007199254740993 }"
  const seed = '4294967297'
  const job = run({ source, backend: 'rust', seed, maxSteps: 2 })
  assert.equal(job.status, 'prepared')
  const result = JSON.parse(execFileSync(process.execPath, ['--no-warnings', 'scripts/evaluate.js', job.command], {
    input: job.inputs[0],
  }))
  assert.equal(result.status, 'ok')
  assert.equal(result.bestTraces[0].seed, Number(seed))
  const values = result.bestTraces[0].states.states.map(state => state.n['#bigint'])
  assert.deepEqual(values, ['-1', '9007199254740992', '18014398509481985'])
})

test('Rust evaluates declarations and runs tests', () => {
  const source = "module demo { var n: int action init = n' = 3 run initTest = init }"
  const { results } = run({ source, backend: 'rust', requests: [
    { operation: 'repl', inputs: ['init', 'val x = n + 1', 'x'] }, { operation: 'test' },
  ] })
  const invoke = job => execFileSync(process.execPath, ['--no-warnings', 'scripts/evaluate.js', job.command], {
    input: job.inputs.join('\n') + '\n', encoding: 'utf8',
  }).trim().split('\n').map(line => JSON.parse(line))
  const values = invoke(results[0]).filter(r => r.response === 'EvaluationResult')
  assert.deepEqual(values.map(r => r.ok), [true, { '#bigint': '4' }])
  assert.equal(invoke(results[1])[0].status, 'passed')
})

test('batch isolates sources and rejects unsupported operations', () => {
  const source = 'module demo { import lib.* from "./lib" val y = x }'
  const result = run({ source, requests: [
    { operation: 'typecheck', files: { 'lib.qnt': 'module lib { pure val x = 3 }' } },
    { operation: 'typecheck' },
    { source: counter, operation: 'verify' },
  ] })
  assert.deepEqual(result.results.map(r => r.status), ['ok', 'error', 'error'])
})

test('upstream commands and Rust evaluator version are accounted for', () => {
  const cli = readFileSync(require.resolve('@informalsystems/quint/dist/src/cli'), 'utf8')
  const commands = Array.from(cli.matchAll(/\.command\((\w+Cmd|veilCommand_1\.veilCmd)\)/g), m => m[1])
  assert.deepEqual(commands, ['parseCmd', 'typecheckCmd', 'compileCmd', 'replCmd', 'runCmd', 'testCmd', 'verifyCmd', 'docsCmd', 'veilCommand_1.veilCmd'])
  const { QUINT_EVALUATOR_VERSION } = require('@informalsystems/quint/dist/src/rust/binaryManager')
  assert.ok(readFileSync('scripts/evaluator.sh', 'utf8').includes('version=' + QUINT_EVALUATOR_VERSION + '\n'))
})
