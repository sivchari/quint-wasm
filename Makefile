JAVY ?= .tools/javy
WASM2GO = github.com/goccy/wasm2go/cmd/wasm2go@v0.9.1

.PHONY: wasm test generate release
wasm: dist/quint.wasm

.tools/javy: scripts/javy.sh
	sh scripts/javy.sh

dist/quint.wasm: $(wildcard src/*.js) scripts/build.js package-lock.json $(JAVY)
	node scripts/build.js
	$(JAVY) build dist/quint.js -o $@ -J javy-stream-io=y -J text-encoding=y

test: wasm
	node --test test/*.test.js

generate: generated/quint.go generated/go.mod

generated/go.mod: go.mod
	mkdir -p generated
	printf 'module github.com/sivchari/quintwasm2go\n\ngo 1.27\n' > $@

.DELETE_ON_ERROR:
generated/quint.go: dist/quint.wasm Makefile
	mkdir -p generated
	go run $(WASM2GO) -pure -i $< -o $@ -pkg quintwasm2go -import github.com/sivchari/quintwasm2go 2>dist/wasm2go.log || { tail -30 dist/wasm2go.log; exit 1; }

.PHONY: test-go
test-go: generate
	go build -o dist/runner ./test/runner
	QUINT_RUNNER=./dist/runner node --test test/*.test.js

release: generate
	tar -czf dist/quint_wasm2go.tar.gz -C generated .
	cd dist && shasum -a 256 quint.wasm quint_wasm2go.tar.gz > SHA256SUMS
