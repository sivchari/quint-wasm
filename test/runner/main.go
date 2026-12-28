// Command runner exercises the generated package with the same requests as WASI.
package main

import (
	"os"

	quint "github.com/sivchari/quintwasm2go"
)

func main() {
	wasi := quint.NewWASI(quint.WASIConfig{
		Stdin:  os.Stdin,
		Stdout: os.Stdout,
		Stderr: os.Stderr,
	})
	quint.NewWithWASI(wasi).Start()
}
