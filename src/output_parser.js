function toNumberOrNaN(value) {
  if (value == null) return NaN;
  const text = String(value).trim();
  if (!text) return NaN;
  if (text === "******" || /^NDM$/i.test(text)) return NaN;
  if (/^[+-]?inf(inity)?$/i.test(text)) {
    return text.startsWith("-") ? -Infinity : Infinity;
  }
  const norm = text.replace(/[dD]/g, "e");
  const n = Number(norm);
  return Number.isFinite(n) ? n : NaN;
}

function stripCarriageControl(line) {
  if (!line) return "";
  const first = line[0];
  if ((first === "0" || first === "1" || first === "+") && line[1] === " ") {
    return line.slice(1);
  }
  return line;
}

function getColumnPositions(headerLine, labels) {
  const positions = [];
  let searchFrom = 0;
  for (const label of labels) {
    const idx = headerLine.indexOf(label, searchFrom);
    if (idx < 0) return null;
    positions.push(idx);
    searchFrom = idx + label.length;
  }
  return positions;
}

function getColumnBoundaries(positions) {
  const starts = [];
  if (!positions || positions.length === 0) return starts;
  starts.push(0);
  for (let i = 1; i < positions.length; i += 1) {
    const mid = Math.floor((positions[i - 1] + positions[i]) / 2);
    starts.push(mid);
  }
  return starts;
}

function parseAlignedRow(line, labels, boundaries) {
  const raw = {};
  const values = {};
  for (const label of labels) {
    raw[label] = null;
    values[label] = NaN;
  }

  const tokenRe =
    /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+-]?\d+)?|\*{2,}|NDM|[+-]?Inf(?:inity)?/gi;
  let match;
  while ((match = tokenRe.exec(line)) !== null) {
    const token = match[0];
    const idx = match.index;
    let col = 0;
    for (let i = 0; i < boundaries.length; i += 1) {
      if (idx >= boundaries[i]) {
        col = i;
      } else {
        break;
      }
    }
    const label = labels[col];
    raw[label] = token;
    values[label] = toNumberOrNaN(token);
  }

  return { raw, values };
}

function parseTable(lines, headerIndex, labels) {
  const headerLine = stripCarriageControl(lines[headerIndex] || "");
  const positions = getColumnPositions(headerLine, labels);
  if (!positions) {
    return { rows: [], nextIndex: headerIndex + 1 };
  }
  const boundaries = getColumnBoundaries(positions);
  const rows = [];
  let i = headerIndex + 1;
  for (; i < lines.length; i += 1) {
    const rawLine = lines[i] || "";
    const line = stripCarriageControl(rawLine);
    const trimmed = line.trim();
    if (!trimmed || trimmed === "0") {
      continue;
    }
    if (!/^[+-]?(?:\d+|\.\d)/.test(trimmed)) {
      break;
    }
    rows.push(parseAlignedRow(line, labels, boundaries));
  }
  return { rows, nextIndex: i };
}

function parseFlightConditions(lines, startIndex) {
  const maxLookahead = 40;
  for (let i = startIndex; i < Math.min(lines.length, startIndex + maxLookahead); i += 1) {
    if (!/REFERENCE DIMENSIONS/i.test(lines[i] || "")) continue;
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j += 1) {
      const line = stripCarriageControl(lines[j] || "");
      const tokens = line.trim().split(/\s+/).filter(Boolean);
      if (tokens.length < 10) continue;
      const nums = tokens.map(toNumberOrNaN).filter((n) => !Number.isNaN(n));
      if (nums.length < 10) continue;
      const values = tokens.map(toNumberOrNaN);
      return {
        mach: values[0],
        altitude: values[1],
        velocity: values[2],
        pressure: values[3],
        temperature: values[4],
        reynolds: values[5],
        refArea: values[6],
        refLengthLong: values[7],
        refLengthLat: values[8],
        refMomentHoriz: values[9],
        refMomentVert: values[10],
      };
    }
  }
  return null;
}

function parseErrorCodes(lines) {
  const errors = [];
  let inBlock = false;
  for (const raw of lines) {
    const line = stripCarriageControl(raw || "");
    if (/ERROR CODES/i.test(line)) {
      inBlock = true;
      continue;
    }
    if (!inBlock) continue;
    if (!line.trim()) break;
    const match = line.match(/^\s*(\d+)\s+([A-Z])\s*-\s*(.*)$/);
    if (!match) continue;
    const count = Number.parseInt(match[1], 10);
    const code = match[2];
    const description = match[3].trim();
    errors.push({ code, count, description });
  }
  return errors;
}

function parseDatcomOutput(rawResult) {
  const stdout = rawResult && rawResult.stdout ? String(rawResult.stdout) : "";
  const stderr = rawResult && rawResult.stderr ? String(rawResult.stderr) : "";
  const outputText =
    rawResult && rawResult.outputText ? String(rawResult.outputText) : "";

  const combined = [stdout, stderr, outputText].filter(Boolean).join("\n").trimEnd();
  const text = combined;
  const lines = text ? text.replace(/\r\n/g, "\n").split("\n") : [];
  const outputLines = outputText ? outputText.replace(/\r\n/g, "\n").split("\n") : [];

  const hasNaN = /\bnan\b/i.test(text);
  const hasFortranError = /(fatal Fortran runtime error|Aborted\(\)|RuntimeError:)/i.test(
    text
  );

  const errorCodes = parseErrorCodes(outputLines);

  const sections = [];
  const extraTables = [];
  const alphaLabels = [
    "ALPHA",
    "CD",
    "CL",
    "CM",
    "CN",
    "CA",
    "XCP",
    "CLA",
    "CMA",
    "CYB",
    "CNB",
    "CLB",
  ];
  const epsilonLabels = ["ALPHA", "Q/QINF", "EPSLON", "D(EPSLON)/D(ALPHA)"];

  let currentConfig = null;
  for (let i = 0; i < outputLines.length; i += 1) {
    const line = stripCarriageControl(outputLines[i] || "");
    if (/CONFIGURATION/i.test(line)) {
      currentConfig = line.trim();
    }

    if (/ALPHA\s+CD\s+CL\s+CM/i.test(line) && /CLB/i.test(line)) {
      const table = parseTable(outputLines, i, alphaLabels);
      sections.push({
        type: "alpha",
        title: currentConfig || "UNKNOWN CONFIGURATION",
        flight: parseFlightConditions(outputLines, i),
        rows: table.rows,
      });
      i = table.nextIndex - 1;
      continue;
    }

    if (/ALPHA\s+Q\/QINF\s+EPSLON/i.test(line)) {
      const table = parseTable(outputLines, i, epsilonLabels);
      extraTables.push({
        type: "epsilon",
        title: "DOWNWASH",
        rows: table.rows,
      });
      i = table.nextIndex - 1;
      continue;
    }
  }

  let vehicleWeight = NaN;
  let levelFlightCl = NaN;
  for (const line of outputLines) {
    let match = line.match(/VEHICLE WEIGHT\s*=\s*([^\s]+)\s*N/i);
    if (match) {
      vehicleWeight = toNumberOrNaN(match[1]);
    }
    match = line.match(/LEVEL FLIGHT LIFT COEFFICIENT\s*=\s*([^\s]+)/i);
    if (match) {
      levelFlightCl = toNumberOrNaN(match[1]);
    }
  }

  return {
    text,
    lines,
    outputText,
    outputLines,
    hasNaN,
    hasFortranError,
    errorCodes,
    sections,
    extraTables,
    vehicleWeight: Number.isNaN(vehicleWeight) ? null : vehicleWeight,
    levelFlightCl: Number.isNaN(levelFlightCl) ? null : levelFlightCl,
  };
}

export { parseDatcomOutput };
