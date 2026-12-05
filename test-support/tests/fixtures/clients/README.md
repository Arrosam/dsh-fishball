# Fixture clients

Classic browser scripts, shaped as DSH serves a package's browser half (`__ModuleLoader__.load`), that
dsh-test-support's own client-graph cases run in the browser sandbox. They belong to no package.

| folder | what it is |
|---|---|
| `chunked/` | a module whose export loads its chunk `client.part.js` on demand; `other.part.js` registers under the same chunk name |
