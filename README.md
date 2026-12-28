# WebDATCOM (WebAssembly)

Digital DATCOM to WebAssembly build scaffold. The repo includes a cached
source archive in sources/ downloaded by scripts/fetch_deps.ps1. The build
uses extracted sources under build/datcom-src.

## Requirements
- Docker or Podman
- Node.js 18+
- PowerShell (Windows) for the helper scripts

## Quick start (Windows)
1) powershell -File scripts/fetch_deps.ps1
2) powershell -File scripts/build.ps1
3) powershell -File scripts/smoke_test.ps1

## npm scripts
- npm run fetch-deps
- npm run build
- npm run smoke

## Outputs
- dist/datcom.js
- dist/datcom.wasm

## API (index.js exports)

### WebDATCOM
- `static load(options?) -> Promise<WebDATCOM>`
  - `moduleUrl`: URL/string to the JS module (default: `dist/datcom.js` beside the package).
  - `wasmUrl`: URL/string to the wasm binary (default: `dist/datcom.wasm` beside the module).
  - `moduleFactory`: Emscripten module factory function (overrides `moduleUrl`).
  - `exportName`: ESM export name when using `moduleUrl` (default: `DatcomModule`).
  - `wasmBinary`: Uint8Array/ArrayBuffer/Buffer to use instead of fetching.
  - `workDir`: FS working directory (default: `/work`).
  - `onStdout` / `onStderr`: callbacks invoked per output line.
  - `moduleOptions` / `locateFile`: forwarded to Emscripten module config.
- `static input(lines?) -> DatcomInput`
- `static Input` (alias for `DatcomInput`)
- `input(lines?) -> DatcomInput` (instance helper)
- `run(inputData, options?) -> Promise<{ raw, output }>`
  - Asynchronous: `await datcom.run(...)`. Safe to call repeatedly on the same
    instance — each call re-instantiates the WASM module with a clean heap
    (a second `callMain()` on a `noExitRuntime` module corrupts the linear
    memory).
  - Input text is normalized to DATCOM's card format: any line whose first
    non-blank character is `$` gets a leading blank so the marker sits in
    column 2 (DATCOM's NMLIST router requires blank col-1 + `$` col-2).
  - `inputData`: string/Uint8Array/Buffer/ArrayBuffer for the input file contents.
  - `options.inputName`: input filename (default: `datcom.inp`).
  - `options.outputName`: output filename (default: `datcom.out`).
  - `options.workDir`: FS directory to run in.
  - `options.files`: extra files to write before running, array of `{ path, data }`.
  - `options.args`: argv array passed to `callMain` (rarely needed).
  - `raw`: `{ stdout, stderr, exitCode, outputText, outputPath, outputExists }`
  - `output`: parsed result from `parseDatcomOutput(raw)`
- `writeFile(path, data)`: write to Emscripten FS. Explicit writes are staged
  into each fresh per-run module.
- `readFile(path, encoding?)`: read from Emscripten FS.
- `exists(path)`: check FS.
- `FS`: Emscripten virtual FS instance.

### DatcomInput
Builder for input files.
- `add(line | lines[])`, `addLines(lines)`: append raw cards/lines.
- `blank(count?)`: add blank lines.
- `build()`, `caseId(value)`, `dim(value)`, `deriv(value)`, `save()`
- `namelist(name, entries)`: build `$NAME ...$` cards (entries can be string or array).
- `toArray()`, `toString()`

### parseDatcomOutput(raw)
Parse DATCOM output into structured sections and tables.
Returns:
- `text`, `lines`, `outputText`, `outputLines`
- `errorCodes`: parsed input error summary (with counts).
- `sections`: alpha tables per configuration; each row has `raw` (strings) and `values` (numbers).
- `extraTables`: additional tables (e.g. downwash `EPSLON`).
- `vehicleWeight`, `levelFlightCl`
- `hasNaN`, `hasFortranError`

Notes:
- WASM loads automatically from dist/ beside the module.
- For custom hosting, pass moduleUrl/wasmUrl to override auto-loading.

## Example
See the smoke test in `tools/smoke_test.js` for a full working session. Minimal usage:

```js
import { WebDATCOM } from "webdatcom-wasm";

const datcom = await WebDATCOM.load();
const input = WebDATCOM.input()
  .build()
  .namelist("FLTCON", "NMACH=1.0, MACH(1)=0.6, NALT=1.0, ALT(1)=6000.0")
  .caseId("DATCOM")
  .dim("M")
  .deriv("DEG")
  .save()
  .toString();

const { raw, output } = await datcom.run(input, {
  inputName: "datcom.inp",
  workDir: "/work",
});
```

## Sources
- scripts/fetch_deps.ps1 stores the DATCOM archive in sources/.
- Verify the PDAS license before redistributing sources.
- Use -Force to re-download the upstream archive.

## Inputs and reference data
- tools/datcom.inp
- tools/datcom.out

## Environment variables
- CONTAINER_RUNTIME: docker or podman
- FLANG_WASM_IMAGE: ghcr.io/r-wasm/flang-wasm:main
- WASM_TARGET: wasm32-unknown-emscripten
- FLANG_FLAGS: extra flang compile flags
- EMCC_FLAGS: extra emcc link flags
- FLANG_ROOT: /opt/flang
- FC or FLANG_BIN: override flang path inside the container
- HOST_MOUNT_ROOT: override host path for the container volume mount
- DATCOM_SOURCE_URL: override the source archive URL (fetch_deps.ps1)

## Notes
- The build script patches datcom.f (WBDRAG BD array size) for flang.
- The output module is built with MODULARIZE=1, EXPORT_ES6=1, and EXPORT_NAME=DatcomModule.

## License
- Build scripts and glue code are LGPL-3.0-or-later.
- Digital DATCOM sources are provided via the cached archive in sources/;
  check the PDAS download page for license terms before distributing.
- See SOURCES.md for source provenance details.
- See COPYING.LESSER and COPYING for the full license text.
- See THIRD_PARTY_NOTICES.md for toolchain/runtime notices.
