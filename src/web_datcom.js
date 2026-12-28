import { WasmRunner, joinPath } from "../tools/wasm_runner.js";
import { DatcomInput } from "./datcom_input.js";
import { parseDatcomOutput } from "./output_parser.js";

// DATCOM's card reader (NMLIST in datcom.f) only recognizes a namelist card
// when column 1 is blank and column 2 is '$'.  Normalize any line that
// starts with '$' so the opener lands in column 2, regardless of whether the
// caller used the DatcomInput builder or passed raw text.
function normalizeCards(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.replace(/\s+$/, "");
      return /^\s*\$/.test(trimmed) ? ` ${trimmed.trimStart()}` : trimmed;
    })
    .join("\n");
}

function inputToText(inputData) {
  if (typeof inputData === "string") return inputData;
  let bytes;
  if (inputData instanceof ArrayBuffer) {
    bytes = new Uint8Array(inputData);
  } else if (ArrayBuffer.isView(inputData)) {
    bytes = new Uint8Array(
      inputData.buffer,
      inputData.byteOffset,
      inputData.byteLength
    );
  } else {
    throw new TypeError(
      "inputData must be a string, Uint8Array, Buffer, or ArrayBuffer"
    );
  }
  return new TextDecoder("utf-8").decode(bytes);
}

class WebDATCOM {
  constructor(runner) {
    this._runner = runner;
  }

  static async load(options = {}) {
    const runner = await WasmRunner.load("datcom", {
      exportName: "DatcomModule",
      ...options,
    });
    return new WebDATCOM(runner);
  }

  static input(lines) {
    return new DatcomInput(lines);
  }

  static get Input() {
    return DatcomInput;
  }

  get FS() {
    return this._runner.FS;
  }

  input(lines) {
    return new DatcomInput(lines);
  }

  writeFile(path, data) {
    this._runner.writeFile(path, data);
  }

  readFile(path, encoding = "utf8") {
    return this._runner.readFile(path, encoding);
  }

  exists(path) {
    return this._runner.exists(path);
  }

  async run(inputData, options = {}) {
    const inputName = options.inputName || "datcom.inp";
    const outputName = options.outputName || "datcom.out";
    const workDir = options.workDir || "/work";
    const files = [];
    if (inputData != null) {
      const text = normalizeCards(inputToText(inputData));
      files.push({ path: inputName, data: text });
    }
    if (Array.isArray(options.files)) {
      files.push(...options.files);
    }

    const result = await this._runner.runWithStdin(`${inputName}\n`, {
      workDir,
      files,
      args: options.args || [],
    });
    const outputPath = joinPath(workDir, outputName);
    const outputExists = this._runner.exists(outputPath);
    const outputText = outputExists
      ? this._runner.readFile(outputPath, "utf8")
      : "";
    const raw = {
      ...result,
      outputPath,
      outputExists,
      outputText,
    };
    const output = parseDatcomOutput(raw);
    return { raw, output };
  }
}

export { WebDATCOM };
