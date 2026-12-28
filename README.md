# quint-wasm

Run the Quint 0.35.1 TypeScript parser, type checker and simulator as a WASI
Preview 1 command. Javy embeds QuickJS in the module. The generated Go package
runs the same command through wasm2go without Node.js or a separate Wasm runtime.

## Build and test

Use Node.js 24, npm, Go 1.27 or later, make, curl, gzip and shasum on Linux
or macOS (arm64 or x86-64). The Makefile downloads and verifies Javy 9.1.0.

```sh
npm ci --ignore-scripts
make test
make test-go
make release
```

The tests compare ITF states and variables with the official Quint CLI using
the TypeScript backend. Run `make generate` before building Go code in a fresh
checkout. Generated files live in `generated/` and are excluded from Git.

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

After `make test-go`, use `dist/runner` in place of `node scripts/run.js`.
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

## Distribution

`make release` creates `dist/quint.wasm`, `dist/quint_wasm2go.tar.gz` and
`dist/SHA256SUMS`. The archive contains the generated package files for
`github.com/sivchari/quintwasm2go`, including embedded data. Keep the files
together. A pushed v-prefixed tag publishes the tested artifacts on GitHub.

Upstream projects: [Quint](https://github.com/quint-co/quint),
[Javy](https://github.com/bytecodealliance/javy) and
[wasm2go](https://github.com/goccy/wasm2go).
