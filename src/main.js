globalThis.process = require('process/browser')
globalThis.global = globalThis
process.stdout = process.stderr = { isTTY: false }

const { parse, compactSourceMap, parseExpressionOrDeclaration } = require('@informalsystems/quint/dist/src/parsing/quintParserFrontend')
const { newIdGenerator } = require('@informalsystems/quint/dist/src/idGenerator')
const { walkExpression, walkDeclaration } = require('@informalsystems/quint/dist/src/ir/IRVisitor')
const { analyzeModules, analyzeInc } = require('@informalsystems/quint/dist/src/quintAnalyzer')
const { Evaluator } = require('@informalsystems/quint/dist/src/runtime/impl/evaluator')
const { newRng } = require('@informalsystems/quint/dist/src/rng')
const { newTraceRecorder } = require('@informalsystems/quint/dist/src/runtime/trace')
const { toItf } = require('@informalsystems/quint/dist/src/itf')
const { produceDocs, toMarkdown } = require('@informalsystems/quint/dist/src/docs')
const { replacer } = require('@informalsystems/quint/dist/src/jsonHelper')
const { rustEvaluatorReplacer } = require('@informalsystems/quint/dist/src/rust/helpers')
const { nameWithNamespaces } = require('@informalsystems/quint/dist/src/runtime/impl/builder')
const { List } = require('immutable')
const JSONbig = require('json-bigint')
const { postprocessTlaplus } = require('@informalsystems/quint/dist/src/tlaplusPostprocessing')
const { compileSpec } = require('./compile')
const cli = require('@informalsystems/quint/dist/src/cliHelpers')
const { sources } = require('./files')

function unwrap(result) {
  if (result.isLeft()) throw Error(result.value.message ?? result.value)
  return result.value
}

function failure(stage, errors) {
  return { status: 'error', stage, errors }
}

async function run(request) {
  const { source, file = 'input.qnt', files = {}, operation = 'simulate' } = request
  if (operation === 'postprocessTlaplus') return { status: 'ok', tla: postprocessTlaplus(request.tla) }
  if (typeof source !== 'string') throw Error('Expected a source string')
  sources.clear()
  for (const [name, text] of Object.entries(files)) sources.set(name, text)
  const idGen = newIdGenerator()
  const parsed = parse(idGen, file, { normalizedPath: file }, source)
  if (parsed.errors.length) return failure('parse', parsed.errors)
  const modules = parsed.modules.map(module => module.name)
  if (operation === 'parse') {
    const sourceMap = request.sourceMap ? compactSourceMap(parsed.sourceMap) : undefined
    return { status: 'ok', modules, ir: parsed.modules, sourceMap }
  }
  if (operation === 'docs') {
    const docs = Object.fromEntries(parsed.modules.map(m => [m.name, Object.fromEntries(produceDocs(m))]))
    const markdown = Object.values(docs).flatMap(entries => Object.values(entries).map(toMarkdown)).join('\n')
    return { status: 'ok', docs, markdown }
  }

  const [errors, analysis] = analyzeModules(parsed.table, parsed.modules)
  if (errors.length) return failure('typecheck', errors)
  if (operation === 'typecheck') return { status: 'ok', modules, ...analysis }

  const main = request.main ?? (modules.length === 1 ? modules[0] : file.split('/').pop().replace(/\.qnt$/, ''))
  if (!modules.includes(main)) throw Error('Specify main from: ' + modules.join(', '))
  const args = { ...request, main, input: file }
  const stage = { ...parsed, ...analysis, idGen, args, path: file }
  const invalid = cli.propertyFlagErrors(args)
  if (invalid.length) return failure(operation, invalid.map(message => ({ message })))
  if (operation === 'compile') return compileSpec(stage)
  if (!['simulate', 'test', 'evaluate', 'repl'].includes(operation)) throw Error('Unknown operation: ' + operation)
  const { seed = '42', maxSteps = 20, maxSamples = 1, nTraces = 1, mbt = true, backend = 'typescript' } = args
  for (const [name, value] of Object.entries({maxSteps, maxSamples, nTraces})) {
    if (!Number.isSafeInteger(value) || value < (name === 'maxSteps' ? 0 : 1)) throw Error('Invalid ' + name)
  }
  if (nTraces > maxSamples) throw Error('nTraces exceeds maxSamples')
  if (!/^\d+$/.test(seed) || (typeof seed !== 'string' && !Number.isSafeInteger(seed))) throw Error('Expected a nonnegative integer seed')
  if (!['typescript', 'rust'].includes(backend)) throw Error('Unknown backend: ' + backend)
  parsed.resolver.switchToModule(main)
  const rng = newRng(BigInt(seed))
  const evaluator = new Evaluator(parsed.table, newTraceRecorder(0, rng, nTraces), rng, mbt)
  if (operation === 'evaluate' || operation === 'repl') {
    return evaluate(stage, evaluator)
  }
  const traces = []
  function collect(index, status, vars, states, name) {
    const trace = unwrap(toItf(vars, states, mbt))
    traces.push({ status, name, ...trace })
  }
  if (operation === 'test') {
    const definitions = parsed.resolver.collector.definitionsByModule.get(main)
    const tests = [...definitions.values()].flat().filter(d => d.kind === 'def' && cli.isMatchingTest(args.match, d.name))
    if (!tests.length) throw Error(cli.noTestsMatchedMessage(args.match))
    if (backend === 'rust') return rustJobs('test', tests.map(test => ({
      name: nameWithNamespaces(test.name, List(test.namespaces)), test_def: test,
      table: parsed.table, seed: BigInt(seed), max_samples: maxSamples, verbosity: 0,
    })))
    const results = tests.map((test, index) => {
      const { frames, ...result } = evaluator.test(test, maxSamples, index, collect)
      return result
    })
    const names = status => results.filter(r => r.status === status).map(r => r.name)
    const failed = names('failed')
    return { status: failed.length ? 'failed' : 'ok', passed: names('passed'), failed, ignored: names('ignored'), results, traces }
  }

  const declared = kind => cli.declaredProperties(stage, main, kind)
  const [condition, invariants] = cli.getInvariants(args, declared('invariant'))
  const { allObservations, stoppingObservations } = cli.getObservations(args, declared('observation'))
  const expression = text => unwrap(cli.toExpr(stage, text))
  const action = flag => unwrap(cli.toExpr(stage, args[flag] ?? flag, { kind: 'action', flag }))
  const init = action('init')
  const step = action('step')
  const observations = allObservations.map(expression)
  if (backend === 'rust') return rustJobs('simulate', [{
    parsed: { modules: [], table: parsed.table, main, init, step,
      invariants: (invariants.length ? invariants : ['true']).map(expression), observations },
    source: file, nruns: maxSamples, nsteps: maxSteps, ntraces: nTraces, nthreads: 1,
    stopping_observations: stoppingObservations, seed: BigInt(seed), mbt, verbosity: 0,
  }])
  const result = evaluator.simulate(init, step, expression(condition), observations, stoppingObservations,
    maxSamples, maxSteps, nTraces, collect)
  const { status, samples, errors: runtimeErrors, observingTraces, stoppedByObservations, traceStatistics } = result
  return { status, samples, traces, errors: runtimeErrors, observations: allObservations,
    observingTraces, stoppedByObservations, traceStatistics }
}

// The Rust evaluator expects JSON numbers even for arbitrary-precision integers.
function rustJobs(command, inputs) {
  return { status: 'prepared', command: command + '-from-stdin', inputs: inputs.map(input => JSONbig.stringify(input, rustEvaluatorReplacer)) }
}

function evaluate(stage, evaluator) {
  const { args, resolver, idGen, sourceMap } = stage
  const inputs = args.operation === 'evaluate' ? [args.expression] : args.inputs
  if (!Array.isArray(inputs) || !inputs.every(x => typeof x === 'string')) throw Error('Expected Quint expressions')
  const commands = []
  const rust = args.backend === 'rust'
  let analysis = stage
  const values = []
  for (const [index, input] of inputs.entries()) {
    const result = parseExpressionOrDeclaration(input, '<input-' + index + '>', idGen, sourceMap)
    if (result.kind === 'error') return failure('parse', result.errors)
    if (result.kind === 'none') {
      values.push(null)
      continue
    }
    if (result.kind === 'expr') walkExpression(resolver, result.expr)
    else for (const decl of result.decls) {
      walkDeclaration(resolver.collector, decl)
      walkDeclaration(resolver, decl)
    }
    if (resolver.errors.length) return failure('resolve', resolver.errors)
    const decls = result.decls ?? [{ kind: 'def', qualifier: 'action', name: 'q::input', expr: result.expr, id: idGen.nextId() }]
    const [errors, next] = analyzeInc(analysis, resolver.table, decls)
    if (errors.length) return failure('typecheck', errors)
    analysis = next
    if (rust) {
      if (result.kind === 'expr') {
        commands.push({ cmd: 'Evaluate', expr: result.expr }, { cmd: 'ReplShift' })
      }
      continue
    }
    evaluator.updateTable(resolver.table)
    if (result.kind === 'declaration') {
      values.push(null)
      continue
    }
    const value = unwrap(evaluator.evaluate(result.expr))
    if (value.kind === 'bool' && value.value) evaluator.replShift()
    values.push(value)
  }
  if (rust) {
    // All references have been resolved to unique IDs in the final table.
    commands.unshift({ cmd: 'Initialize', table: resolver.table, seed: BigInt(args.seed ?? '42'), verbosity: 0 })
    return rustJobs('repl', commands)
  }
  return args.operation === 'evaluate' ? { status: 'ok', value: values[0] } : { status: 'ok', values }
}

function readRequest() {
  let buffer = new Uint8Array(16384)
  let length = 0
  for (;;) {
    if (length === buffer.length) {
      const next = new Uint8Array(length * 2)
      next.set(buffer)
      buffer = next
    }
    const count = Javy.IO.readSync(0, buffer.subarray(length))
    if (!count) break
    length += count
  }
  return JSON.parse(new TextDecoder().decode(buffer.subarray(0, length)))
}

async function execute(request) {
  try {
    return await run(request)
  } catch (error) {
    return failure(request?.operation ?? 'simulate', [{ message: error.message }])
  }
}

function write(response) {
  const json = JSON.stringify(response, (k, v) => typeof v === 'bigint' ? String(v) : replacer(k, v))
  const output = new TextEncoder().encode(json)
  for (let offset = 0; offset < output.length;) {
    const written = Javy.IO.writeSync(1, output.subarray(offset))
    if (!written) throw Error('Short write')
    offset += written
  }
}

async function main() {
  const { requests, ...request } = readRequest()
  if (!requests) return execute(request)
  const results = []
  for (const item of requests) results.push(await execute({ ...request, ...item }))
  return { status: 'ok', results }
}
main().then(write, error => write(failure('request', [{ message: error.message }])))
