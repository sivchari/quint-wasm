const sources = new Map()
exports.sources = sources
exports.readFileSync = path => {
  if (!sources.has(path)) throw new Error('Missing source: ' + path)
  return sources.get(path)
}
