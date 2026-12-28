// DATCOM's card reader (NMLIST in datcom.f) only recognizes a namelist card
// when column 1 is blank and column 2 is '$'.  Normalize any line that
// starts with '$' so the opener lands in column 2.
function normalizeCard(line) {
  const trimmed = line.replace(/\s+$/, "");
  if (/^\s*\$/.test(trimmed)) {
    return ` ${trimmed.trimStart()}`;
  }
  return trimmed;
}

class DatcomInput {
  constructor(lines = []) {
    this._lines = [];
    this.addLines(lines);
  }

  add(line) {
    if (Array.isArray(line)) {
      return this.addLines(line);
    }
    if (line == null) return this;
    this._lines.push(normalizeCard(String(line)));
    return this;
  }

  addLines(lines) {
    if (!lines) return this;
    for (const line of lines) {
      this.add(line);
    }
    return this;
  }

  blank(count = 1) {
    const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 1;
    for (let i = 0; i < n; i += 1) {
      this._lines.push("");
    }
    return this;
  }

  build() {
    return this.add("BUILD");
  }

  caseId(value) {
    return this.add(`CASEID ${value}`);
  }

  dim(value) {
    return this.add(`DIM ${value}`);
  }

  deriv(value) {
    return this.add(`DERIV ${value}`);
  }

  save() {
    return this.add("SAVE");
  }

  namelist(name, entries) {
    if (!name) {
      throw new TypeError("namelist requires a name.");
    }
    if (entries == null || entries === "") {
      return this.add(`$${name}$`);
    }
    if (Array.isArray(entries)) {
      return this.add(`$${name} ${entries.join(" ")}$`);
    }
    return this.add(`$${name} ${entries}$`);
  }

  toArray() {
    return [...this._lines];
  }

  toString() {
    return this._lines.join("\n") + "\n";
  }
}

export { DatcomInput };
