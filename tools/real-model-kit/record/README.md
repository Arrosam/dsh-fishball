# Recording the fixtures again (scripted model, no key)

Needed when the board tools, the persona or the snapshots of the version under test have changed. Not on the owner's computer, since this starts DSHs.

1. Checkouts, each with its `node_modules`: the version under test; the same with `git apply patches/change-5-tool-wording.patch`; and for the speed pairs d37b47ae and ff0d13ed.
2. `export FBTEST_DSH_VERSIONS=<folder of DSH versions>`, Node 24 on the PATH.
3. `WT=<checkout> bash run.sh record <what> <variant> <port> [cards]`:
   - `choice base` on the version under test, `choice after5` on the patched one (about 100 s each: they wait for a watch to find something)
   - `speed-main` and `speed-project`: `base` on d37b47ae, `after12` on ff0d13ed, each with 10 and 30 cards, for example `record speed-main base 19801 10`
   Different ports may run side by side.
4. `node pack.mjs out ../fixtures`. It stops if a request is not a prefix of the next one, and it takes out the paths, ports and ids of the machine.
