/** The package name in a bare specifier, including its scope when present. */
export const bareName = (specifier) => {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}
