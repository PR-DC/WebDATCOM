"use strict";

function isNode() {
  return (
    typeof process !== "undefined" &&
    process.versions &&
    process.versions.node
  );
}

function toPosixPath(value) {
  return String(value).replace(/\\/g, "/");
}

function joinPath(base, rel) {
  const b = toPosixPath(base || "");
  const r = toPosixPath(rel || "");
  if (!b) return r;
  if (!r) return b;
  if (r.startsWith("/")) return r;
  return `${b.replace(/\/$/, "")}/${r}`;
}

function dirname(pathValue) {
  const normalized = toPosixPath(pathValue || "");
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return "/";
  return normalized.slice(0, idx);
}

function ensureDir(fs, dirPath) {
  const normalized = toPosixPath(dirPath || "");
  if (!normalized || normalized === "/") return;
  const parts = normalized.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current += `/${part}`;
    if (!fs.analyzePath(current).exists) {
      fs.mkdir(current);
    }
  }
}

function toBytes(data) {
  if (data == null) return new Uint8Array(0);
  if (typeof data === "string") {
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(data);
    }
    if (typeof Buffer !== "undefined") {
      return Uint8Array.from(Buffer.from(data, "utf8"));
    }
  }
  if (data instanceof Uint8Array) return data;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) {
    return new Uint8Array(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  throw new Error("Unsupported input type for bytes.");
}

function fromBytes(data, encoding) {
  if (!encoding) return data;
  const enc = encoding === "utf8" ? "utf-8" : encoding;
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder(enc).decode(data);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(data).toString(encoding);
  }
  throw new Error("TextDecoder not available.");
}

function callMain(module, args) {
  let exitCode = 0;
  try {
    module.callMain(args);
  } catch (err) {
    if (err && err.name === "ExitStatus") {
      exitCode = err.status || 0;
    } else {
      throw err;
    }
  }
  return exitCode;
}

function linesToText(lines) {
  if (!lines.length) return "";
  return lines.join("\n");
}

function toUrl(value, baseUrl) {
  if (!value) return null;
  if (value instanceof URL) return value;
  try {
    return new URL(value);
  } catch {
    return new URL(value, baseUrl);
  }
}

async function resolveModuleFactory(artifactBase, options) {
  const moduleUrl =
    toUrl(options.moduleUrl, import.meta.url) ||
    new URL(`../dist/${artifactBase}.js`, import.meta.url);
  let moduleFactory = options.moduleFactory;

  if (!moduleFactory) {
    const mod = await import(moduleUrl.href);
    moduleFactory = mod.default || (options.exportName ? mod[options.exportName] : undefined);
  }

  if (typeof moduleFactory !== "function") {
    throw new Error(`Module factory not available for ${artifactBase}.`);
  }

  return { moduleFactory, moduleUrl };
}

class WasmRunner {
  constructor(factory, moduleOptions, state, workDir, module) {
    this._factory = factory;
    this._moduleOptions = moduleOptions;
    this._state = state;
    this._workDir = workDir || "/work";
    this._module = module;
    this._hasRun = false;
    this._stagedFiles = new Map();
  }

  static async load(artifactBase, options = {}) {
    const { moduleFactory, moduleUrl } = await resolveModuleFactory(
      artifactBase,
      options
    );

    const state = {
      stdout: [],
      stderr: [],
      stdin: null,
      stdinOffset: 0,
    };

    const onStdout =
      typeof options.onStdout === "function" ? options.onStdout : null;
    const onStderr =
      typeof options.onStderr === "function" ? options.onStderr : null;

    const moduleOptions = {
      noInitialRun: true,
      noExitRuntime: true,
      print(text) {
        const line = String(text);
        state.stdout.push(line);
        if (onStdout) onStdout(line);
      },
      printErr(text) {
        const line = String(text);
        state.stderr.push(line);
        if (onStderr) onStderr(line);
      },
      stdin() {
        if (!state.stdin) return null;
        if (state.stdinOffset >= state.stdin.length) return null;
        return state.stdin[state.stdinOffset++];
      },
    };

    if (options.wasmBinary) {
      moduleOptions.wasmBinary = toBytes(options.wasmBinary);
    }

    if (options.moduleOptions && typeof options.moduleOptions === "object") {
      const { print, printErr, stdin, locateFile, ...rest } = options.moduleOptions;
      Object.assign(moduleOptions, rest);
      if (!options.locateFile && !options.wasmUrl && locateFile) {
        moduleOptions.locateFile = locateFile;
      }
    }

    if (options.locateFile) {
      moduleOptions.locateFile = options.locateFile;
    } else if (options.wasmUrl) {
      const wasmUrl = toUrl(options.wasmUrl, moduleUrl);
      moduleOptions.locateFile = (file) => {
        if (file.endsWith(".wasm")) {
          return wasmUrl.href;
        }
        return file;
      };
    }

    const module = await moduleFactory({ ...moduleOptions });
    return new WasmRunner(
      moduleFactory,
      moduleOptions,
      state,
      options.workDir,
      module
    );
  }

  get _mod() {
    if (!this._module) {
      throw new Error("WasmRunner: no active module — call runWithStdin() first");
    }
    return this._module;
  }

  get FS() {
    return this._mod.FS;
  }

  exists(pathValue) {
    const path = toPosixPath(pathValue);
    return this._mod.FS.analyzePath(path).exists;
  }

  writeFile(pathValue, data) {
    const path = toPosixPath(pathValue);
    const target = path.startsWith("/")
      ? path
      : joinPath(this._mod.FS.cwd(), path);
    const content = toBytes(data).slice();
    ensureDir(this._mod.FS, dirname(target));
    this._mod.FS.writeFile(target, content);
    this._stagedFiles.set(target, content);
  }

  readFile(pathValue, encoding = "utf8") {
    const path = toPosixPath(pathValue);
    const data = this._mod.FS.readFile(path);
    return fromBytes(data, encoding);
  }

  async runWithStdin(stdinText, options = {}) {
    // Re-instantiate the WASM module on every call so each run starts with a
    // clean heap.  Calling callMain() a second time on the same
    // noExitRuntime module corrupts the linear memory ("memory access
    // out of bounds") — the same pattern WebVSPAERO uses (a fresh module
    // per solve).
    if (this._hasRun) {
      this._module = await this._factory({ ...this._moduleOptions });
    }
    this._hasRun = true;
    const module = this._module;
    const state = this._state;

    state.stdout.length = 0;
    state.stderr.length = 0;
    if (stdinText == null) {
      state.stdin = null;
      state.stdinOffset = 0;
    } else {
      state.stdin = toBytes(stdinText);
      state.stdinOffset = 0;
    }

    const workDir = toPosixPath(options.workDir || this._workDir || "");
    if (workDir) {
      ensureDir(module.FS, workDir);
      module.FS.chdir(workDir);
    }

    for (const [target, content] of this._stagedFiles) {
      ensureDir(module.FS, dirname(target));
      module.FS.writeFile(target, content);
    }

    const files = options.files || [];
    for (const file of files) {
      if (!file || !file.path) continue;
      const dest = toPosixPath(file.path);
      const target = dest.startsWith("/") ? dest : joinPath(workDir, dest);
      ensureDir(module.FS, dirname(target));
      module.FS.writeFile(target, toBytes(file.data));
    }

    const exitCode = callMain(module, options.args || []);
    return {
      stdout: linesToText(state.stdout),
      stderr: linesToText(state.stderr),
      exitCode,
    };
  }
}

export { WasmRunner, isNode, joinPath, toPosixPath };
