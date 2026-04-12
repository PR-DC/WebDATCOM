import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const buildDir = path.join(root, "build");
const srcDir = path.join(buildDir, "datcom-src");
const distDir = path.join(root, "dist");
const objDir = path.join(buildDir, "obj");

if (!fs.existsSync(srcDir)) {
  fail("Missing build/datcom-src. Put Digital DATCOM Fortran sources there.");
}

function collectSources(dir, results) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSources(full, results);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (ext === ".for" || ext === ".f" || ext === ".f77" || ext === ".f90") {
      results.push(full);
    }
  }
}

function normalizeLineEndings(filePath) {
  const original = fs.readFileSync(filePath, "utf8");
  const normalized = original.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized !== original) {
    fs.writeFileSync(filePath, normalized);
  }
}

function patchDatcomBounds(filePath) {
  const pattern =
    /DIMENSION\s+A\(195\),\s*B\(49\),\s*BD\(59\),\s*WB\(39\),\s*D\(55\),\s*BW\(21\),\s*BODY\(2\),\s*WING\(2\)/;
  const replacement =
    "DIMENSION A(195),B(49),BD(762),WB(39),D(55),BW(21),BODY(2),WING(2)";
  const original = fs.readFileSync(filePath, "utf8");
  if (!pattern.test(original)) {
    return;
  }
  const updated = original.replace(pattern, replacement);
  fs.writeFileSync(filePath, updated);
  console.log("Patched DATCOM bounds in", filePath);
}

function rewriteCommonGlobals(inputPath, outputPath) {
  const original = fs.readFileSync(inputPath, "utf8");
  let updated = original.replace(/^(\s*@[^=]+=\s*)common\s+/gm, "$1");
  updated = updated.replace(
    /^(\s*@[^=]+=\s*)external\s+((dso_local\s+)?global\s+)(.*),\s*align/gm,
    "$1$3global $4 zeroinitializer, align"
  );
  updated = updated.replace(
    /^(\s*@[^=]+=\s*)external\s+((dso_local\s+)?global\s+)(.*)$/gm,
    "$1$3global $4 zeroinitializer"
  );
  fs.writeFileSync(outputPath, updated);
}

const sources = [];
collectSources(srcDir, sources);
sources.sort();

if (sources.length === 0) {
  fail("No Fortran sources found under build/datcom-src.");
}

for (const source of sources) {
  normalizeLineEndings(source);
}

const datcomMain = sources.find(
  (src) => path.basename(src).toLowerCase() === "datcom.f"
);
if (datcomMain) {
  patchDatcomBounds(datcomMain);
}

fs.mkdirSync(objDir, { recursive: true });
fs.mkdirSync(distDir, { recursive: true });

const runtime = process.env.CONTAINER_RUNTIME || "docker";
const image = process.env.FLANG_WASM_IMAGE || "ghcr.io/r-wasm/flang-wasm:main";
const wasmTarget = process.env.WASM_TARGET || "wasm32-unknown-emscripten";
const extraFlags = (process.env.FLANG_FLAGS || "").trim();
const extraLinkFlags = (process.env.EMCC_FLAGS || "").trim();
const flangRoot = process.env.FLANG_ROOT || "/opt/flang";
const flangOverride = (process.env.FC || process.env.FLANG_BIN || "").trim();

const version = spawnSync(runtime, ["--version"], { encoding: "utf8" });
if (version.error) {
  fail("Container runtime not found: " + runtime);
}

function dockerRun(args, options) {
  return spawnSync(runtime, args, { encoding: "utf8", ...options });
}

let flangCmd = flangOverride;
if (!flangCmd) {
  const detect = dockerRun(
    [
      "run",
      "--rm",
      image,
      "sh",
      "-lc",
      `command -v flang-new || command -v flang || { test -x ${flangRoot}/host/bin/flang && echo ${flangRoot}/host/bin/flang; } || { test -x ${flangRoot}/host/bin/flang-new && echo ${flangRoot}/host/bin/flang-new; }`,
    ],
    { encoding: "utf8" }
  );
  if (detect.status !== 0) {
    if (detect.stdout) {
      console.error(detect.stdout.trim());
    }
    if (detect.stderr) {
      console.error(detect.stderr.trim());
    }
    fail("Unable to find flang inside container image " + image);
  }
  const flangPath = detect.stdout.trim().split(/\s+/).pop();
  if (!flangPath) {
    fail("No flang binary detected inside container image " + image);
  }
  flangCmd = flangPath;
}

let emccCmd = "";
const emccCheck = dockerRun(
  [
    "run",
    "--rm",
    image,
    "sh",
    "-lc",
    "command -v emcc || { test -x /opt/emsdk/upstream/emscripten/emcc && echo /opt/emsdk/upstream/emscripten/emcc; }",
  ],
  { encoding: "utf8" }
);
if (emccCheck.status !== 0) {
  fail("Unable to find emcc inside container image " + image);
}
emccCmd = emccCheck.stdout.trim().split(/\s+/).pop();
if (!emccCmd) {
  fail("Unable to resolve emcc path inside container image " + image);
}

const runtimeFind = dockerRun(
    [
      "run",
      "--rm",
      image,
      "sh",
      "-lc",
      `find ${flangRoot} -path '*wasm*' -name libFortranRuntime.a -print -quit`,
    ],
    { encoding: "utf8" }
  );
  let runtimeLib = runtimeFind.stdout.trim();
  if (runtimeFind.status !== 0 || !runtimeLib) {
    const fallback = dockerRun(
      [
        "run",
        "--rm",
        image,
        "sh",
        "-lc",
        `find ${flangRoot} -name libFortranRuntime.a -print -quit`,
      ],
      { encoding: "utf8" }
    );
    runtimeLib = fallback.stdout.trim();
  }
  if (!runtimeLib) {
    fail("Could not locate libFortranRuntime.a inside container image " + image);
  }
const runtimeDir = path.posix.dirname(runtimeLib);
const runtimeList = dockerRun(
  ["run", "--rm", image, "sh", "-lc", `ls -1 ${runtimeDir}/*.a`],
  { encoding: "utf8" }
);
if (runtimeList.status !== 0) {
  fail("Failed to list Fortran runtime libraries in " + runtimeDir);
}
const runtimeLibs = runtimeList.stdout.split(/\s+/).filter(Boolean);
if (runtimeLibs.length === 0) {
  fail("No Fortran runtime libraries found in " + runtimeDir);
}

const hostRoot = process.env.HOST_MOUNT_ROOT || root;
const containerRoot = "/work";

function toContainerPath(hostPath) {
  const rel = path.relative(root, hostPath).split(path.sep).join("/");
  return `${containerRoot}/${rel}`;
}

const baseFlags = ["-O2", "-ffree-form", "-w", `--target=${wasmTarget}`];
if (extraFlags.length > 0) {
  baseFlags.push(...extraFlags.split(/\s+/));
}

const objects = [];
const usedNames = new Map();
const primarySource = datcomMain || sources[0];

for (const source of sources) {
  const base = path.basename(source, path.extname(source));
  const count = usedNames.get(base) || 0;
  usedNames.set(base, count + 1);
  const objName = count === 0 ? `${base}.o` : `${base}_${count + 1}.o`;
  const objPath = path.join(objDir, objName);
  const containerObj = toContainerPath(objPath);
  const containerSrc = toContainerPath(source);
  objects.push(containerObj);

  if (source === primarySource) {
    const irPath = path.join(buildDir, `${base}.ll`);
    const globalsPath = path.join(buildDir, `${base}_globals.ll`);
    const containerIr = toContainerPath(irPath);
    const containerGlobals = toContainerPath(globalsPath);

    console.log("Compiling IR", path.relative(root, source));
    const emitIr = dockerRun(
      [
        "run",
        "--rm",
        "-v",
        `${hostRoot}:${containerRoot}`,
        "-w",
        containerRoot,
        image,
        flangCmd,
        "-S",
        "-emit-llvm",
        ...baseFlags,
        "-o",
        containerIr,
        containerSrc,
      ],
      { stdio: "inherit" }
    );
    if (emitIr.status !== 0) {
      process.exit(emitIr.status || 1);
    }
    if (!fs.existsSync(irPath)) {
      fail("Expected IR not found at " + irPath);
    }

    rewriteCommonGlobals(irPath, globalsPath);

    console.log("Compiling globals", path.relative(root, globalsPath));
    const compileGlobals = dockerRun(
      [
        "run",
        "--rm",
        "-v",
        `${hostRoot}:${containerRoot}`,
        "-w",
        containerRoot,
        image,
        emccCmd,
        "-c",
        "-O2",
        "-o",
        containerObj,
        containerGlobals,
      ],
      { stdio: "inherit" }
    );
    if (compileGlobals.status !== 0) {
      process.exit(compileGlobals.status || 1);
    }
  } else {
    console.log("Compiling", path.relative(root, source));
    const compile = dockerRun(
      [
        "run",
        "--rm",
        "-v",
        `${hostRoot}:${containerRoot}`,
        "-w",
        containerRoot,
        image,
        flangCmd,
        "-c",
        ...baseFlags,
        "-o",
        containerObj,
        containerSrc,
      ],
      { stdio: "inherit" }
    );
    if (compile.status !== 0) {
      process.exit(compile.status || 1);
    }
  }

  if (!fs.existsSync(objPath)) {
    fail("Expected object not found at " + objPath);
  }
}

const outputJs = path.join(distDir, "datcom.js");
const outputWasm = path.join(distDir, "datcom.wasm");
const containerOut = toContainerPath(outputJs);

const linkFlags = [
  "-O2",
  "-s",
  "MODULARIZE=1",
  "-s",
  "EXPORT_NAME=DatcomModule",
  "-s",
  "EXPORT_ES6=1",
  "-s",
  "FORCE_FILESYSTEM=1",
  "-s",
  "ALLOW_MEMORY_GROWTH=1",
  "-s",
  "EXPORTED_RUNTIME_METHODS=[\"FS\",\"callMain\"]",
  "-s",
  "ENVIRONMENT=web,worker,node",
  "-s",
  "INVOKE_RUN=0",
  "-s",
  "NO_EXIT_RUNTIME=1",
];
if (extraLinkFlags.length > 0) {
  linkFlags.push(...extraLinkFlags.split(/\s+/));
}

console.log("Linking DATCOM...");
const link = dockerRun(
  [
    "run",
    "--rm",
    "-v",
    `${hostRoot}:${containerRoot}`,
    "-w",
    containerRoot,
    image,
    emccCmd,
    ...objects,
    ...runtimeLibs,
    ...linkFlags,
    "-o",
    containerOut,
  ],
  { stdio: "inherit" }
);
if (link.status !== 0) {
  process.exit(link.status || 1);
}

if (!fs.existsSync(outputJs)) {
  fail("Build completed but output JS not found at " + outputJs);
}
if (!fs.existsSync(outputWasm)) {
  fail("Build completed but output wasm not found at " + outputWasm);
}

console.log("Wrote", outputJs);
console.log("Wrote", outputWasm);
