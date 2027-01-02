# quint-wasm

Run the Quint 0.35.1 frontend and TypeScript evaluator in `quint.wasm` and
the official Rust evaluator v0.8.0 in `evaluator.wasm`. Both use WASI Preview 1.
The host passes JSON using standard streams. No Quint CLI runs inside either module.

## Build and test

Use Node.js 24, Rust with rustup, npm, make, curl, gzip and shasum on Linux
or macOS (arm64 or x86-64). The Makefile downloads and verifies Javy 9.1.0.

```sh
rustup target add wasm32-wasip1
npm ci --ignore-scripts
make test
make release
```

The tests compare ITF states and variables with the official Quint CLI using
the TypeScript backend.

## Run a specification

Send one JSON object on stdin per instance. Read the JSON response on stdout.

```sh
node scripts/run.js <<'JSON'
{
  "source": "module counter { var n: int action init = n' = 0 action step = n' = n + 1 invariant small = n < 2 }",
  "maxSteps": 3
}
JSON
```

The example returns `status: "violation"` after two increments. Inspect
`traces[0].states` for the state sequence, `mbt::actionTaken` and
`mbt::nondetPicks`. Operations report diagnostics in `errors` with status
`error`. Check the JSON status even when the process exits successfully.

| Field | Meaning | Default |
| --- | --- | --- |
| source | Quint source text | required |
| operation | `parse` returns module IR, `typecheck` returns inferred types, `simulate` returns ITF traces | simulate |
| file | Relative path of the entry source | input.qnt |
| files | Imported sources keyed by normalized relative path, including the .qnt suffix | {} |
| main | Module to simulate | required when multiple modules are present |
| seed | Nonnegative integer or decimal string | 42 |
| maxSteps | Maximum steps per run | 20 |
| maxSamples | Number of runs to attempt | 1 |
| nTraces | Traces to retain, at most maxSamples | 1 |

Simulation uses the named actions `init` and `step` and checks visible
invariants. It samples executions and can stop early on a violation.
An `ok` response covers the sampled runs only. ITF integers use `#bigint`.
BigInt fields in parser and type checker output are encoded as decimal strings.
Imports resolve only through the supplied files. The browser bundle uses
Lodash structural comparison in place of Node's isDeepStrictEqual.

## Library operations

Use `operation` to select the API. All inputs accept `source`, `file`, `files`
and `main`. Send `requests` as an array of overrides to reuse the loaded JS
runtime. Requests have independent sources and state. A batch returns
`results` in order. Check each result for diagnostics.

- `parse` accepts `sourceMap: true` for compact source locations.
- `typecheck` returns types, effects and inferred modes by IR identifier.
- `docs` returns structured entries by module and declaration plus Markdown.
- `compile` returns the main module, types and lookup tables. Set `flatten`
  to false to keep imports. The default target is JSON.
- `evaluate` takes an `expression`. For a stateful REPL, send `operation: "repl"`
  with an array of `inputs` containing expressions and declarations. TypeScript
  returns Quint IR values and a null entry for a declaration. A new request
  starts a new session. Terminal commands and history files belong to the host.
- `test` selects definitions ending in Test by default or accepts a `match`
  regular expression. Inspect passed, failed, ignored, results and traces.
- `simulate` supports custom `init`, `step`, `invariants`, `noInvariant`,
  `observation` (an array of stopping conditions), `witnesses` and `mbt`.
  Simulation metadata defaults to enabled. An observation can return `observed`.

### Rust evaluation

For simulation, tests and expressions, set `backend` to `rust`. A `prepared`
response contains a command and serialized input strings. Run `evaluator.wasm`
with the command as argv[1]. Send one input per invocation for simulation
and tests, or all inputs joined with newlines in one call for `repl-from-stdin`.
The script `node scripts/evaluate.js COMMAND` is a sample host. The Rust
evaluator returns ITF values. The single-threaded WASI build uses Rust's
allocator and adjusts the tagged integer range for 32-bit pointers.
Seeded simulation is single-threaded in upstream Quint as well.

### TLA+ output

Like Quint, the TLA+ target needs the external Apalache printer. With Java
installed, pipe a request into `node scripts/tlaplus.js [host:port]`. The
official connector can download and start Apalache if necessary. A custom
host can instead send the `apalache` string from `compile` with `target:
"tlaplus"` as the qnt source to Apalache's TLA command, then call
`postprocessTlaplus` with the returned `tla`. Model checking stays in
`quint verify`.

## Distribution

`make release` creates `dist/quint.wasm`, `dist/evaluator.wasm` and `dist/SHA256SUMS`. Merging the tagpr release pull request publishes all three files on GitHub after the tests pass.

Upstream projects: [Quint](https://github.com/quint-co/quint) and
[Javy](https://github.com/bytecodealliance/javy).
