#!/bin/sh
set -eu
version=v0.8.0
archive=.tools/evaluator-$version.tar.gz
mkdir -p .tools dist
if ! test -f "$archive"; then
  curl -fsSL "https://codeload.github.com/quint-co/quint/tar.gz/refs/tags/evaluator/$version" -o "$archive"
fi
echo "49006a83f32fab352ea72babcb8b09795d498c1154a67d27b159a8d8e92a996a  $archive" | shasum -a 256 -c -
tar -xzf "$archive" -C .tools --strip-components=1 "quint-evaluator-$version/evaluator"
cd .tools/evaluator
# WASI uses Rust's system allocator. Keep the native dependency in the lockfile.
node <<'JS'
const fs = require('fs')
function replace(file, pattern, replacement) {
  const src = fs.readFileSync(file, 'utf8')
  if (!src.includes(pattern)) throw Error('Check upstream changes in ' + file)
  fs.writeFileSync(file, src.replace(pattern, replacement))
}
replace('Cargo.toml', 'mimalloc =', '[target.\'cfg(not(target_os = "wasi"))\'.dependencies]\nmimalloc =')
replace('src/main.rs', '#[global_allocator]', '#[cfg(not(target_os = "wasi"))]\n#[global_allocator]')
// Upstream asserts one and two machine words on a 64-bit host.
replace('src/value.rs', 'size_of::<Value>() == 8', 'size_of::<Value>() == std::mem::size_of::<usize>()')
replace('src/evaluator.rs', 'size_of::<EvalResult>() == 16', 'size_of::<EvalResult>() == 2 * std::mem::size_of::<usize>()')
// The tag occupies three bits of a pointer. On wasm32 only signed 29-bit
// integers fit inline. Let the original heap representation handle the rest.
replace('src/value.rs', '(self.0.addr() as i64) >> TAG_BITS', '((self.0.addr() as isize) >> TAG_BITS) as i64')
replace('src/value.rs', '(n << TAG_BITS) >> TAG_BITS == n', '(((n as isize) << TAG_BITS) >> TAG_BITS) as i64 == n')
// Seeds are 64-bit even when the target's usize is 32-bit.
for (let i = 0; i < 2; i++) {
  replace('src/main.rs', 'seed: usize,', 'seed: u64,')
  replace('src/main.rs', 'seed: t.seed as usize,', 'seed: t.seed,')
}
replace('src/main.rs', 'seed: seed as usize,', 'seed,')
JS
cargo build --target wasm32-wasip1 --locked --release
cp target/wasm32-wasip1/release/quint_evaluator.wasm ../../dist/evaluator.wasm
