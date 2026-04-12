# Source Information (Digital DATCOM)

This package builds Digital DATCOM into WebAssembly.

If you distribute the .wasm output, ensure you comply with the license terms
for Digital DATCOM from PDAS, and provide the exact sources and build scripts
used to create the binary.

Upstream source:
- Name: Digital DATCOM
- License: see the PDAS download page
- Download page: https://www.pdas.com/datcomdownload.html
- Download script: scripts/fetch_deps.ps1
- The download script records the URL and SHA256 in this file.
- Local archive path: sources/
- Verify the PDAS license before redistributing sources.
- Default selection: first archive link on the download page unless
  DATCOM_SOURCE_URL is set.

Build modifications (applied by scripts/fetch_deps.ps1 and tools/build.js):
- Patch datcom.f array bounds (WBDRAG BD array size) for flang compatibility.
- Patch datcom.f format arrays for flang runtime.
- Replace SCRATCH file opens with named files for wasm compatibility.
- Adjust input unit handling to avoid stdin reuse.
- Patch SWRITE format assembly for wasm runtime.

If you distribute binaries, record the exact source you used:
- DATCOM source URL: https://www.pdas.com/packages/datcom.zip
- DATCOM source SHA256: 32c4a87fe5b1311b8136cccca33d17f692878503b1f42be116389cb3912a7042

