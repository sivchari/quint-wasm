#!/bin/sh
set -eu
version=v9.1.0
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) target=arm-macos; hash=99e9ec6a8e8c98e119d137c08a921d2443d3b873c675a5571e1800f4451e6294 ;;
  Darwin-x86_64) target=x86_64-macos; hash=6eed2927575dc2b3fb5a1563eee1ce0874e6da91c9cec39a728c9377a8cc7b5a ;;
  Linux-aarch64) target=arm-linux; hash=826962f0e82354cf97d6e928ea36777872bbae76c626e326948e0367c4b55cb5 ;;
  Linux-x86_64) target=x86_64-linux; hash=a68b122d48eb3dfc1b801d4e14c39271fde3638243d3272d206e376ac9189e39 ;;
  *) echo 'Unsupported Javy build host' >&2; exit 1 ;;
esac
mkdir -p .tools
file="javy-$target-$version.gz"
curl -fsSL --retry 2 "https://github.com/bytecodealliance/javy/releases/download/$version/$file" -o ".tools/$file"
echo "$hash  .tools/$file" | shasum -a 256 -c -
gzip -dc ".tools/$file" > .tools/javy.tmp
chmod +x .tools/javy.tmp
mv .tools/javy.tmp .tools/javy
