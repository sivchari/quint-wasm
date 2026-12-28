JAVY ?= .tools/javy

.PHONY: wasm test release
wasm: dist/quint.wasm

.tools/javy: scripts/javy.sh
	sh scripts/javy.sh

dist/quint.wasm: $(wildcard src/*.js) scripts/build.js package-lock.json $(JAVY)
	node scripts/build.js
	$(JAVY) build dist/quint.js -o $@ -J javy-stream-io=y -J text-encoding=y

test: wasm
	node --test test/*.test.js

release: wasm
	cd dist && shasum -a 256 quint.wasm > SHA256SUMS
