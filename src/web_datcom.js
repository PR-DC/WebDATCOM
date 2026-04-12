import { WasmRunner, joinPath } from "../tools/wasm_runner.js";
import { DatcomInput } from "./datcom_input.js";
import { parseDatcomOutput } from "./output_parser.js";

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

  run(inputData, options = {}) {
    const inputName = options.inputName || "datcom.inp";
    const outputName = options.outputName || "datcom.out";
    const workDir = options.workDir || "/work";
    const files = [];
    if (inputData != null) {
      files.push({ path: inputName, data: inputData });
    }
    if (Array.isArray(options.files)) {
      files.push(...options.files);
    }

    const result = this._runner.runWithStdin(`${inputName}\n`, {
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
