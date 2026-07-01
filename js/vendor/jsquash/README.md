# Vendored jSquash codecs

WASM image codecs from the [jSquash](https://github.com/jamsinclair/jSquash)
project (Apache-2.0), which packages the codecs from Google's
[Squoosh](https://github.com/GoogleChromeLabs/squoosh):

- `jpeg/` — `@jsquash/jpeg` 1.6.0 (MozJPEG encoder)
- `oxipng/` — `@jsquash/oxipng` 2.3.0 (oxipng PNG optimizer)

Local modifications:

- `oxipng/optimise.js` — reduced to the single-threaded build. The
  multi-threaded build requires cross-origin isolation (COOP/COEP) headers
  that GitHub Pages cannot serve, and the upstream module imports the bare
  specifier `wasm-feature-detect`, which doesn't resolve without a bundler.

Everything else is unmodified from the published npm packages.
