JAVY ?= .tools/javy

.PHONY: wasm test release
wasm: dist/quint.wasm dist/evaluator.wasm

dist/evaluator.wasm: scripts/evaluator.sh
	sh scripts/evaluator.sh

.tools/javy: scripts/javy.sh
	sh scripts/javy.sh

dist/quint.wasm: $(wildcard src/*.js) scripts/build.js package-lock.json $(JAVY)
	node scripts/build.js
	$(JAVY) build dist/quint.js -o $@ -J javy-stream-io=y -J text-encoding=y -J event-loop=y

test: wasm
	node --test test/*.test.js

release: wasm
	cd dist && shasum -a 256 quint.wasm evaluator.wasm > SHA256SUMS
