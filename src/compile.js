const { compile } = require('@informalsystems/quint/dist/src/cliCommands')
const { convertInit } = require('@informalsystems/quint/dist/src/ir/initToPredicate')
const { findTlaplusNameCollisions } = require('@informalsystems/quint/dist/src/tlaplusNames')
const { apalacheInputStage } = require('@informalsystems/quint/dist/src/cliHelpers')
const { projectStageForApalache } = require('@informalsystems/quint/dist/src/compileToTlaplus')
const { jsonStringOfOutputStage } = require('@informalsystems/quint/dist/src/cliReporting')

function checked(result) {
  if (result.isLeft()) {
    const err = result.value
    throw Error(err.stage?.errors?.[0]?.explanation ?? err.msg ?? err[0]?.message ?? 'Compilation failed')
  }
  return result.value
}

exports.compileSpec = async stage => {
  stage.args.target ??= 'json'
  if (!['json', 'tlaplus'].includes(stage.args.target)) throw Error('Unknown compilation target')
  const compiled = checked(await compile(stage))
  const { mainModule, table, types, effects, modes } = compiled
  if (stage.args.target === 'json') return { status: 'ok', ir: [mainModule], types, effects, modes, table }

  // TLA+ printing is an Apalache service. Prepare the same input as Quint.
  const declarations = mainModule.declarations.filter(d => d.kind !== 'def' || d.qualifier !== 'run')
  const main = checked(convertInit({ ...mainModule, declarations }, table, modes))
  const input = checked(apalacheInputStage(compiled, main))
  const collisions = findTlaplusNameCollisions(input.modules[0])
  if (collisions.length) return { status: 'error', stage: 'compile', errors: collisions }
  return { status: 'prepared', apalache: jsonStringOfOutputStage(projectStageForApalache(input)) }
}
