#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebDATCOM } from "../index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function normalize(text) {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trimEnd();
}

function firstMismatch(expectedLines, actualLines) {
  const max = Math.max(expectedLines.length, actualLines.length);
  for (let i = 0; i < max; i += 1) {
    const expected = expectedLines[i] ?? "";
    const actual = actualLines[i] ?? "";
    if (expected !== actual) {
      return { line: i + 1, expected, actual };
    }
  }
  return null;
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const toolsDir = path.join(root, "tools");
  const distDir = path.join(root, "dist");
  const jsPath = path.join(distDir, "datcom.js");
  const wasmPath = path.join(distDir, "datcom.wasm");
  const inputPath = path.join(toolsDir, "datcom.inp");
  const expectedPath = path.join(toolsDir, "datcom.out");

  if (!fs.existsSync(jsPath)) {
    fail("Missing dist/datcom.js. Run scripts/build.ps1 first.");
  }
  if (!fs.existsSync(wasmPath)) {
    fail("Missing dist/datcom.wasm. Run scripts/build.ps1 first.");
  }
  if (!fs.existsSync(inputPath)) {
    fail("Missing input file at tools/datcom.inp.");
  }
  if (!fs.existsSync(expectedPath)) {
    fail("Missing reference output at tools/datcom.out.");
  }

  const inputData = fs.readFileSync(inputPath);
  const datcom = await WebDATCOM.load();
  const result = datcom.run(inputData, {
    inputName: "datcom.inp",
    workDir: "/work",
  });

  const { raw } = result;

  if (raw.exitCode !== 0) {
    console.error("Smoke test failed: DATCOM exited with code", raw.exitCode);
    if (raw.stderr && raw.stderr.trim()) {
      console.error(raw.stderr.trim());
    }
    process.exit(1);
  }

  if (!raw.outputExists) {
    console.error("Smoke test failed: datcom.out not produced.");
    if (raw.stderr && raw.stderr.trim()) {
      console.error(raw.stderr.trim());
    }
    process.exit(1);
  }

  const actualRaw = raw.outputText;
  const actual = normalize(actualRaw);
  const expectedRaw = fs.readFileSync(expectedPath, "utf8");
  const expected = normalize(expectedRaw);

  if (expected !== actual) {
    console.error("Smoke test failed: output mismatch.");
    console.error("Expected:", expectedPath);
    console.error("Actual:  ", raw.outputPath);
    const mismatch = firstMismatch(expected.split("\n"), actual.split("\n"));
    if (mismatch) {
      console.error("First mismatch at line", mismatch.line);
      console.error("Expected:", mismatch.expected);
      console.error("Actual:  ", mismatch.actual);
    }
    console.error("Actual output:");
    process.stderr.write(actualRaw);
    if (!actualRaw.endsWith("\n")) {
      process.stderr.write("\n");
    }
    process.exit(1);
  }

  console.log("Smoke test passed.");
  console.log("Output matched", expectedPath);
  console.log("Actual output:");
  process.stdout.write(actualRaw);
  if (!actualRaw.endsWith("\n")) {
    process.stdout.write("\n");
  }
}

main().catch((err) => {
  console.error("Smoke test failed:", err && err.message ? err.message : err);
  process.exit(1);
});
