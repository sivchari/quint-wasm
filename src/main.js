globalThis.process = require('process/browser')
globalThis.global = globalThis
process.stdout = process.stderr = { isTTY: false }

const { parse, parseExpressionOrDeclaration } = require('@informalsystems/quint/dist/src/parsing/quintParserFrontend')
const { newIdGenerator } = require('@informalsystems/quint/dist/src/idGenerator')
const { walkExpression } = require('@informalsystems/quint/dist/src/ir/IRVisitor')
const { analyzeModules } = require('@informalsystems/quint/dist/src/quintAnalyzer')
const { Evaluator } = require('@informalsystems/quint/dist/src/runtime/impl/evaluator')
const { newRng } = require('@informalsystems/quint/dist/src/rng')
const { newTraceRecorder } = require('@informalsystems/quint/dist/src/runtime/trace')
const { toItf } = require('@informalsystems/quint/dist/src/itf')
const { sources } = require('./files')

function run(request) {
  const { source, file = 'input.qnt', files = {}, operation = 'simulate' } = request
  if (typeof source !== 'string') throw Error('Expected a source string')
  for (const [name, text] of Object.entries(files)) sources.set(name, text)
  const ids = newIdGenerator()
  const parsed = parse(ids, file, { normalizedPath: file }, source)
  if (parsed.errors.length) return { status: 'error', stage: 'parse', errors: parsed.errors }
  const modules = parsed.modules.map(module => module.name)
  if (operation === 'parse') return { status: 'ok', modules, ir: parsed.modules }

  const [errors, analysis] = analyzeModules(parsed.table, parsed.modules)
  if (errors.length) return { status: 'error', stage: 'typecheck', errors }
  if (operation === 'typecheck') {
    return { status: 'ok', modules, types: Object.fromEntries(analysis.types) }
  }
  if (operation !== 'simulate') throw Error('Unknown operation: ' + operation)
  const main = request.main ?? (modules.length === 1 ? modules[0] : undefined)
  if (!modules.includes(main)) throw Error('Specify main from: ' + modules.join(', '))
  return simulate(request, main, parsed, ids)
}

function simulate(request, main, parsed, ids) {
  const { seed = '42', maxSteps = 20, maxSamples = 1, nTraces = 1 } = request
  for (const [name, value] of Object.entries({maxSteps, maxSamples, nTraces})) {
    if (!Number.isSafeInteger(value) || value < (name === 'maxSteps' ? 0 : 1)) {
      throw Error('Invalid ' + name)
    }
  }
  if (nTraces > maxSamples) throw Error('nTraces exceeds maxSamples')
  if (!/^\d+$/.test(seed) || (typeof seed !== 'string' && !Number.isSafeInteger(seed))) {
    throw Error('Expected a nonnegative integer seed')
  }
  const { resolver } = parsed
  resolver.switchToModule(main)
  function expression(text, action = false) {
    const result = parseExpressionOrDeclaration(text, '<input>', ids, parsed.sourceMap)
    if (result.kind !== 'expr') throw Error('Invalid expression: ' + text)
    walkExpression(resolver, result.expr)
    if (resolver.errors.length) throw Error(resolver.errors[0].message)
    if (action && resolver.table.get(result.expr.id)?.qualifier !== 'action') {
      throw Error('Expected an action: ' + text)
    }
    return result.expr
  }

  // Follow Quint's CLI rule for locally visible invariants.
  const definitions = resolver.collector.definitionsByModule.get(main)
  const invariants = [...definitions]
    .filter(([name, defs]) => !name.includes('::') && defs.some(d => d.qualifier === 'invariant'))
    .map(([name]) => name)
  const init = expression('init', true)
  const step = expression('step', true)
  const invariant = expression(invariants.join(' and ') || 'true')
  const rng = newRng(BigInt(seed))
  const recorder = newTraceRecorder(0, rng, nTraces)
  const evaluator = new Evaluator(resolver.table, recorder, rng, true)
  const traces = []
  function collect(index, status, vars, states) {
    const trace = toItf(vars, states, true)
    if (trace.isLeft()) throw Error(trace.value)
    traces.push({ status, ...trace.value })
  }
  const result = evaluator.simulate(init, step, invariant, [], [], maxSamples, maxSteps, nTraces, collect)
  return { status: result.status, samples: result.samples, traces, errors: result.errors }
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

let response
try {
  response = run(readRequest())
} catch (error) {
  response = { status: 'error', errors: [{ message: error.message }] }
}
const json = JSON.stringify(response, (_, value) => typeof value === 'bigint' ? String(value) : value)
const output = new TextEncoder().encode(json)
let offset = 0
while (offset < output.length) {
  const written = Javy.IO.writeSync(1, output.subarray(offset))
  if (!written) throw Error('Short write')
  offset += written
}
