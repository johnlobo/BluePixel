import { parseAddress, renderGraphics, pixelInfo, lastAddress, greyPalette } from "./graphics-viewer.js";
const status = document.querySelector("#debugger-status");
const registers = document.querySelector("#registers");
const disassembly = document.querySelector("#disassembly");
const breakpoints = document.querySelector("#breakpoints");
const pcLabel = document.querySelector("#pc");
const memoryGrid = document.querySelector("#memory-grid");
const memoryAddressField = document.querySelector("#memory-address");
const stack = document.querySelector("#stack");
const tStates = document.querySelector("#t-states");
const disassemblyAddressField = document.querySelector("#disassembly-address");
let disassemblyStart = null;
let followPC = true;
let memoryRendered = false;
const MEMORY_BYTES = 0x10000;
const MEMORY_ROW_HEIGHT = 20;
const DISASSEMBLY_ROW_HEIGHT = 16;
const VIRTUAL_ROWS = 48;
let disassemblyRenderStart = -1;
let memoryRenderStart = -1;
let disassemblyScrollQueued = false;
let memoryScrollQueued = false;
let symbols = [];
let symbolsAtAddress = new Map();

function bridge() {
  if (!window.opener || window.opener.closed) return null;
  try { return window.opener.bluePixelDebugger || null; }
  catch { return null; }
}

function hex(value, digits = 4) {
  return `#${Number(value).toString(16).toUpperCase().padStart(digits, "0")}`;
}

function parseHexAddress(value) {
  const raw = value.trim().replace(/^(#|0x)/i, "");
  return /^[\da-f]{1,4}$/i.test(raw) ? Number.parseInt(raw, 16) : null;
}

function refreshSymbols() {
  symbols = bridge()?.getSymbols() || [];
  symbols.sort((a, b) => a.address - b.address || a.name.localeCompare(b.name));
  symbolsAtAddress = new Map();
  for (const symbol of symbols) {
    const names = symbolsAtAddress.get(symbol.address) || [];
    names.push(symbol.name); symbolsAtAddress.set(symbol.address, names);
  }
  renderSymbolList();
}

function renderSymbolList() {
  const list = document.querySelector("#symbol-list");
  if (!list) return;
  const query = document.querySelector("#symbol-filter").value.trim().toLowerCase();
  const filtered = symbols.filter(symbol => !query || symbol.name.toLowerCase().includes(query) || hex(symbol.address).toLowerCase().includes(query));
  document.querySelector("#symbol-count").textContent = `${filtered.length} of ${symbols.length} symbols`;
  if (!filtered.length) {
    const empty = document.createElement("p"); empty.className = "symbol-empty";
    empty.textContent = symbols.length ? "No symbols match this search." : "No symbols loaded. Use Load Symbols… to open a symbol file.";
    list.replaceChildren(empty); return;
  }
  list.replaceChildren(...filtered.map(symbol => {
    const button = document.createElement("button"); button.type = "button"; button.className = "symbol-row";
    const address = document.createElement("code"); address.textContent = hex(symbol.address);
    const name = document.createElement("span"); name.textContent = symbol.name;
    button.append(address, name);
    button.addEventListener("click", () => {
      const pc = Number(bridge()?.getState().pc) & 0xFFFF;
      followPC = false; document.querySelector("#follow-pc").classList.remove("active");
      disassemblyRenderStart = -1; renderDisassembly(symbol.address, pc, true);
      document.querySelector("#symbol-dialog").close();
    });
    return button;
  }));
}

function renderMemory(start = null, resetScroll = false) {
  const api = bridge();
  if (!api) return;
  if (start !== null) {
    if (start < 0 || start > 0xFFFF) {
      status.textContent = "Enter a hexadecimal address from 0000 to FFFF.";
      return;
    }
  }
  const firstRow = Math.max(0, Math.min(0xFFF, Math.floor(start !== null && resetScroll ? start / 16 : memoryGrid.scrollTop / MEMORY_ROW_HEIGHT)));
  if (firstRow === memoryRenderStart && !resetScroll) return;
  memoryRenderStart = firstRow;
  const startAddress = firstRow * 16;
  memoryAddressField.value = startAddress.toString(16).toUpperCase().padStart(4, "0");
  const rowCount = Math.min(VIRTUAL_ROWS, 0x1000 - firstRow);
  let bytes;
  try { bytes = api.readMemory(startAddress, rowCount * 16); }
  catch (error) { status.textContent = `Could not read memory: ${error.message}`; return; }
  const rows = [];
  const top = document.createElement("div"); top.className = "virtual-spacer";
  top.style.height = `${firstRow * MEMORY_ROW_HEIGHT}px`;
  rows.push(top);
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    const rowAddress = startAddress + rowIndex * 16;
    const row = document.createElement("div"); row.className = "memory-row";
    const label = document.createElement("code"); label.className = "memory-row-label"; label.textContent = hex(rowAddress);
    row.append(label);
    let ascii = "";
    for (let column = 0; column < 16; column++) {
      const address = (rowAddress + column) & 0xFFFF;
      const value = bytes[rowIndex * 16 + column];
      ascii += value >= 0x20 && value <= 0x7E ? String.fromCharCode(value) : ".";
      const byte = document.createElement("input");
      byte.className = "memory-byte"; byte.value = value.toString(16).toUpperCase().padStart(2, "0");
      byte.maxLength = 2; byte.inputMode = "text"; byte.setAttribute("aria-label", `Memory ${hex(address)}`);
      byte.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); byte.blur(); } });
      byte.addEventListener("change", () => {
        const raw = byte.value.trim();
        if (!/^[\da-f]{2}$/i.test(raw)) {
          status.textContent = "Enter exactly two hexadecimal digits for a memory byte.";
          byte.value = bytes[rowIndex * 16 + column].toString(16).toUpperCase().padStart(2, "0");
          return;
        }
        bridge()?.writeMemory(address, Number.parseInt(raw, 16));
        memoryRenderStart = -1; renderMemory();
      });
      row.append(byte);
    }
    const asciiView = document.createElement("code"); asciiView.className = "memory-ascii"; asciiView.textContent = ascii;
    asciiView.setAttribute("aria-label", `ASCII ${hex(rowAddress)}: ${ascii}`);
    row.append(asciiView);
    rows.push(row);
  }
  const bottom = document.createElement("div"); bottom.className = "virtual-spacer";
  bottom.style.height = `${(0x1000 - firstRow - rowCount) * MEMORY_ROW_HEIGHT}px`;
  rows.push(bottom);
  memoryGrid.replaceChildren(...rows);
  if (resetScroll && start !== null) memoryGrid.scrollTop = firstRow * MEMORY_ROW_HEIGHT;
}

function renderBreakpoints(items) {
  const api = bridge();
  if (!api) return;
  breakpoints.replaceChildren(...items.map(bp => {
    const row = document.createElement("div"); row.className = "breakpoint-row";
    const heading = document.createElement("div"); heading.className = "breakpoint-heading";
    const range = bp.start === bp.end ? hex(bp.start) : `${hex(bp.start)}–${hex(bp.end)}`;
    const description = document.createElement("span"); description.textContent = `${bp.type} ${range}`;
    const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      api.removeBreakpoint(bp.id);
      renderBreakpoints(api.getState().breakpoints);
    });
    heading.append(description, remove);

    const condition = document.createElement("form"); condition.className = "bp-condition";
    const expression = document.createElement("input"); expression.className = "condition-expression";
    expression.value = bp.condition; expression.maxLength = 150; expression.placeholder = "condition (optional)";
    expression.setAttribute("aria-label", `Condition for ${bp.type} breakpoint ${range}`);
    const pass = document.createElement("input"); pass.className = "condition-pass"; pass.type = "number";
    pass.min = "0"; pass.step = "1"; pass.value = String(bp.passCount); pass.title = "Pass count; 0 stops on every match";
    pass.setAttribute("aria-label", "Pass count");
    const apply = document.createElement("button"); apply.type = "submit"; apply.textContent = "Apply";
    condition.append(expression, pass, apply);
    condition.addEventListener("submit", event => {
      event.preventDefault();
      const passCount = Number.parseInt(pass.value, 10);
      if (!Number.isInteger(passCount) || passCount < 0) {
        status.textContent = "Pass count must be zero or a positive integer.";
        return;
      }
      const result = api.setBreakpointCondition(bp.id, expression.value.trim(), passCount);
      status.textContent = result.ok ? "Breakpoint condition applied." : `Condition error: ${result.error}`;
      renderBreakpoints(api.getState().breakpoints);
    });
    const log = document.createElement("form"); log.className = "bp-condition";
    const message = document.createElement("input"); message.className = "condition-expression";
    message.value = bp.log || ""; message.maxLength = 159; message.placeholder = "log message (optional; breakpoint will not stop)";
    const applyLog = document.createElement("button"); applyLog.textContent = "Set Log";
    log.append(message, applyLog);
    log.addEventListener("submit", event => { event.preventDefault(); api.setBreakpointLog(bp.id, message.value); status.textContent = message.value ? "Logpoint applied." : "Logpoint removed."; renderBreakpoints(api.getState().breakpoints); });
    row.append(heading, condition, log);
    return row;
  }));
}

function renderDisassembly(start, pc, resetScroll = false) {
  const api = bridge(); if (!api) return;
  const targetAddress = start & 0xFFFF;
  const firstAddress = Math.max(0, Math.min(0xFFFF, Math.floor(resetScroll ? targetAddress : disassembly.scrollTop / DISASSEMBLY_ROW_HEIGHT)));
  disassemblyStart = firstAddress;
  if (firstAddress === disassemblyRenderStart && !resetScroll) return;
  disassemblyRenderStart = firstAddress;
  disassemblyAddressField.value = firstAddress.toString(16).toUpperCase().padStart(4, "0");
  const rowCount = Math.min(VIRTUAL_ROWS, 0x10000 - firstAddress);
  const instructions = api.getInstructions(firstAddress, rowCount, true);
  const rows = instructions.map(instruction => {
    const row = document.createElement("div");
    row.dataset.address = String(instruction.address);
    const dataRow = /^(DB|DW)\b/i.test(instruction.text.trim());
    row.className = `instruction ${dataRow ? "instruction-data" : "instruction-code"}${instruction.address === pc ? " current" : ""}`;
    const toggle = document.createElement("button");
    toggle.type = "button"; toggle.className = "bp-toggle";
    toggle.textContent = instruction.breakpoint ? "●" : "○";
    toggle.title = `${instruction.breakpoint ? "Remove" : "Add"} breakpoint at ${hex(instruction.address)}`;
    toggle.setAttribute("aria-label", toggle.title);
    toggle.addEventListener("click", () => { api.toggleBreakpoint(instruction.address); disassemblyRenderStart = -1; renderDisassembly(disassemblyStart, pc); });
    const address = document.createElement("code"); address.className = "instruction-address"; address.textContent = hex(instruction.address);
    const bytes = document.createElement("code"); bytes.className = "instruction-bytes";
    bytes.textContent = instruction.bytes.map(value => value.toString(16).toUpperCase().padStart(2, "0")).join(" ");
    const symbol = document.createElement("span"); symbol.className = "instruction-symbol";
    symbol.textContent = symbolsAtAddress.get(instruction.address)?.join(", ") || "";
    const text = document.createElement("code"); text.className = "instruction-asm";
    const parts = /^(\S+)([\s\S]*)$/.exec(instruction.text);
    if (parts) {
      const mnemonic = document.createElement("span"); mnemonic.className = "instruction-mnemonic";
      mnemonic.textContent = parts[1]; text.append(mnemonic);
      for (const part of parts[2].split(/(#[\da-f]+|0x[\da-f]+|\$[\da-f]+|&[\da-f]+|%[01]+|\b\d+\b)/i).filter(Boolean)) {
        if (/^(?:#[\da-f]+|0x[\da-f]+|\$[\da-f]+|&[\da-f]+|%[01]+|\d+)$/i.test(part)) {
          const literal = document.createElement("span"); literal.className = "instruction-literal";
          literal.textContent = part; text.append(literal);
        } else text.append(document.createTextNode(part));
      }
    } else text.textContent = instruction.text;
    row.append(toggle, address, bytes, text, symbol); return row;
  });
  const top = document.createElement("div"); top.className = "virtual-spacer";
  top.style.height = `${firstAddress * DISASSEMBLY_ROW_HEIGHT}px`;
  const bottom = document.createElement("div"); bottom.className = "virtual-spacer";
  bottom.style.height = `${(0x10000 - firstAddress - rowCount) * DISASSEMBLY_ROW_HEIGHT}px`;
  disassembly.replaceChildren(top, ...rows, bottom);
  if (resetScroll) disassembly.scrollTop = targetAddress * DISASSEMBLY_ROW_HEIGHT;
}

function render() {
  const api = bridge();
  if (!api) {
    status.textContent = "The emulator window is no longer available.";
    return;
  }
  let state;
  try { state = api.getState(); }
  catch { status.textContent = "The emulator is reloading. Reopen the debugger with F7."; return; }

  status.textContent = `${state.message} · ${state.running ? "Running" : "Paused"}`;
  pcLabel.textContent = `PC ${hex(state.pc)}`;
  tStates.textContent = api.getTstates();
  const pcInView = state.pc >= disassemblyStart && state.pc < disassemblyStart + VIRTUAL_ROWS;
  if (disassemblyStart === null || (followPC && !pcInView)) {
    renderDisassembly(state.pc, state.pc, true);
  } else {
    for (const row of disassembly.children) if (row.dataset.address) row.classList.toggle("current", Number(row.dataset.address) === state.pc);
  }
  disassembly.dataset.pc = String(state.pc);
  const items = Object.entries(state.registers).filter(([name]) => name !== "T");
  registers.replaceChildren(...items.map(([name, value]) => {
    const cell = document.createElement("div");
    cell.className = "register";
    const label = document.createElement("span"); label.textContent = name;
    const output = document.createElement("code");
    output.textContent = hex(value, name === "T" ? 8 : name === "IM" || name === "IFF" ? 2 : 4);
    cell.append(label, output);
    return cell;
  }));

  const sp = Number(state.registers.SP) & 0xFFFF;
  const stackBytes = api.readMemory(sp, 64);
  stack.replaceChildren(...Array.from({ length: 32 }, (_, index) => {
    const address = (sp + index * 2) & 0xFFFF;
    const value = stackBytes[index * 2] | (stackBytes[index * 2 + 1] << 8);
    const row = document.createElement("div"); row.className = `stack-row${index === 0 ? " stack-top" : ""}`;
    const addr = document.createElement("code"); addr.textContent = hex(address);
    const word = document.createElement("code"); word.textContent = hex(value);
    const symbol = document.createElement("span"); symbol.className = "stack-symbol";
    symbol.textContent = symbolsAtAddress.get(value)?.join(", ") || "";
    row.append(addr, word, symbol); return row;
  }));

  if (!breakpoints.contains(document.activeElement)) renderBreakpoints(state.breakpoints);
  if (!memoryRendered) { renderMemory(); memoryRendered = true; }
}

document.querySelector("#continue").addEventListener("click", () => bridge()?.resume());
document.querySelector("#pause").addEventListener("click", () => bridge()?.pause());
document.querySelector("#step").addEventListener("click", () => bridge()?.stepInto());
document.querySelector("#step-over").addEventListener("click", () => bridge()?.stepOver());
document.querySelector("#step-out").addEventListener("click", () => bridge()?.stepOut());
document.querySelector("#screen-view").addEventListener("change", event => bridge()?.screenView(event.currentTarget.value));
document.querySelector("#reset-t-states").addEventListener("click", () => { bridge()?.resetTstates(); render(); });
document.querySelector("#close-window").addEventListener("click", () => window.close());
const symbolInput = document.querySelector("#symbol-file");
document.querySelector("#load-symbols").addEventListener("click", () => symbolInput.click());
document.querySelector("#show-symbols").addEventListener("click", () => {
  refreshSymbols(); document.querySelector("#symbol-dialog").showModal();
});
document.querySelector("#close-symbols").addEventListener("click", () => document.querySelector("#symbol-dialog").close());
document.querySelector("#symbol-filter").addEventListener("input", renderSymbolList);
document.querySelector("#clear-symbols").addEventListener("click", () => {
  const api = bridge(); api?.clearSymbols(); refreshSymbols();
  if (api) { disassemblyRenderStart = -1; renderDisassembly(disassemblyStart ?? api.getState().pc, api.getState().pc); }
  document.querySelector("#symbol-status").textContent = "Symbols cleared";
});
symbolInput.addEventListener("change", async () => {
  const file = symbolInput.files?.[0]; if (!file) return;
  const api = bridge(); if (!api) return;
  api.clearSymbols();
  let loaded = 0;
  const parseValue = token => {
    let value = token;
    if (value.startsWith("%")) return /^[01]+$/.test(value.slice(1)) ? parseInt(value.slice(1), 2) : null;
    if (/^[#&$]/.test(value)) return /^[\da-f]+$/i.test(value.slice(1)) ? parseInt(value.slice(1), 16) : null;
    if (/^0x[\da-f]+$/i.test(value)) return parseInt(value.slice(2), 16);
    if (/^[\da-f]+h$/i.test(value)) return parseInt(value.slice(0, -1), 16);
    if (/^\d+$/.test(value)) return parseInt(value, 10);
    return null;
  };
  for (const rawLine of (await file.text()).split(/\r?\n/)) {
    const line = rawLine.trim(); if (!line || /^[;*]/.test(line)) continue;
    const tokens = line.split(/[\s=]+/).filter(Boolean);
    if (tokens.length < 2) continue;
    let name = "", address = null;
    if (/^DEF$/i.test(tokens[0]) && tokens.length >= 3) { name = tokens[1]; address = parseValue(tokens[2]); }
    else if (/^al$/i.test(tokens[0]) && tokens.length >= 3) { name = tokens[2].replace(/^\./, ""); address = parseValue(tokens[1]); }
    else if (/^[\da-f]{8}$/i.test(tokens[0])) { address = parseInt(tokens[0], 16); name = tokens[1]; }
    else {
      name = tokens[0].replace(/:$/, "");
      for (const token of tokens.slice(1)) { if (/^equ$/i.test(token) || /^bytes$/i.test(token)) continue; address = parseValue(token); if (address !== null) break; }
    }
    if (name && address !== null && address >= 0 && address <= 0xFFFF && !/^(l__|s__|\.__\.)/.test(name) && api.setSymbol(name, address)) loaded++;
  }
  refreshSymbols();
  disassemblyRenderStart = -1;
  const currentPC = api.getState().pc;
  renderDisassembly(disassemblyStart ?? currentPC, currentPC);
  document.querySelector("#symbol-status").textContent = `${loaded} symbols loaded`;
  symbolInput.value = ""; render();
});
document.querySelector("#breakpoint-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = document.querySelector("#breakpoint-address");
  const raw = input.value.trim().replace(/^(#|0x)/i, "");
  if (!/^[\da-f]{1,4}$/i.test(raw)) {
    status.textContent = "Enter a hexadecimal address from 0000 to FFFF.";
    return;
  }
  bridge()?.addBreakpoint(Number.parseInt(raw, 16));
  input.value = "";
  render();
});
document.querySelector("#memory-form").addEventListener("submit", event => {
  event.preventDefault();
  const address = parseHexAddress(memoryAddressField.value);
  if (address === null) { status.textContent = "Enter a hexadecimal address from 0000 to FFFF."; return; }
  memoryRenderStart = -1; renderMemory(address, true);
  memoryRendered = true;
});
document.querySelector("#disassembly-form").addEventListener("submit", event => {
  event.preventDefault();
  const address = parseHexAddress(disassemblyAddressField.value);
  if (address === null) { status.textContent = "Enter a hexadecimal address from 0000 to FFFF."; return; }
  followPC = false; document.querySelector("#follow-pc").classList.remove("active");
  disassemblyRenderStart = -1; renderDisassembly(address, Number(bridge()?.getState().pc) & 0xFFFF, true);
});
document.querySelector("#data-range-form").addEventListener("submit", event => {
  event.preventDefault();
  const start = parseHexAddress(document.querySelector("#data-range-start").value);
  const end = parseHexAddress(document.querySelector("#data-range-end").value);
  if (start === null || end === null || start > end) {
    status.textContent = "Enter a valid data range from 0000 to FFFF, with start ≤ end.";
    return;
  }
  const api = bridge(); api?.markData(start, end);
  document.querySelector("#data-range-start").value = "";
  document.querySelector("#data-range-end").value = "";
  status.textContent = `Marked ${hex(start)}–${hex(end)} as data.`;
  const pc = Number(api?.getState().pc) & 0xFFFF;
  disassemblyRenderStart = -1; renderDisassembly(disassemblyStart, pc);
});
document.querySelector("#clear-data").addEventListener("click", () => {
  const address = parseHexAddress(document.querySelector("#disassembly-address").value);
  if (address === null) return;
  const api = bridge(); api?.clearData(address);
  status.textContent = `Cleared data marking at ${hex(address)}.`;
  const pc = Number(api?.getState().pc) & 0xFFFF;
  disassemblyRenderStart = -1; renderDisassembly(disassemblyStart, pc);
});
document.querySelector("#disassembly-prev").addEventListener("click", () => {
  followPC = false; document.querySelector("#follow-pc").classList.remove("active");
  disassemblyRenderStart = -1; renderDisassembly(Math.max(0, disassemblyStart - 0x100), Number(bridge()?.getState().pc) & 0xFFFF, true);
});
document.querySelector("#disassembly-next").addEventListener("click", () => {
  followPC = false; document.querySelector("#follow-pc").classList.remove("active");
  disassemblyRenderStart = -1; renderDisassembly(Math.min(0xFFFF, disassemblyStart + 0x100), Number(bridge()?.getState().pc) & 0xFFFF, true);
});
document.querySelector("#follow-pc").addEventListener("click", () => {
  followPC = true; document.querySelector("#follow-pc").classList.add("active");
  const pc = Number(bridge()?.getState().pc) & 0xFFFF; disassemblyRenderStart = -1; renderDisassembly(pc, pc, true);
});
const stopFollowingPC = () => {
  if (!followPC) return;
  followPC = false;
  document.querySelector("#follow-pc").classList.remove("active");
};
disassembly.addEventListener("wheel", stopFollowingPC, { passive: true });
disassembly.addEventListener("pointerdown", stopFollowingPC);
disassembly.addEventListener("keydown", event => {
  if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) stopFollowingPC();
});

disassembly.addEventListener("scroll", () => {
  if (disassemblyScrollQueued) return;
  disassemblyScrollQueued = true;
  requestAnimationFrame(() => { disassemblyScrollQueued = false; renderDisassembly(disassemblyStart ?? 0, Number(bridge()?.getState().pc) & 0xFFFF); });
});
memoryGrid.addEventListener("scroll", () => {
  if (memoryScrollQueued) return;
  memoryScrollQueued = true;
  requestAnimationFrame(() => { memoryScrollQueued = false; renderMemory(); });
});
document.querySelector("#memory-breakpoint-form").addEventListener("submit", event => {
  event.preventDefault();
  const start = parseHexAddress(document.querySelector("#memory-bp-start").value);
  const end = parseHexAddress(document.querySelector("#memory-bp-end").value);
  if (start === null || end === null || start > end) {
    status.textContent = "Enter a valid memory range from 0000 to FFFF, with start ≤ end.";
    return;
  }
  const write = document.querySelector("#memory-bp-access").value === "write";
  const id = bridge()?.addMemoryBreakpoint(start, end, write);
  if (id >= 0) {
    document.querySelector("#memory-bp-start").value = "";
    document.querySelector("#memory-bp-end").value = "";
    renderBreakpoints(bridge().getState().breakpoints);
  } else status.textContent = "Could not add memory breakpoint; the breakpoint limit may be reached.";
});

// ---- History, watches and logpoints ----
const historyDialog = document.querySelector("#history-dialog");
function renderHistory() {
  const api = bridge(); if (!api) return;
  api.historyEnable(true);
  const history = api.history(1024);
  document.querySelector("#history-info").textContent = `${history.total} instructions, newest first`;
  document.querySelector("#history-list").replaceChildren(...history.instructions.map((item, index) => {
    const row = document.createElement("button"); row.type = "button"; row.className = "history-row";
    const instruction = api.getInstructions(item.pc, 1)[0];
    row.innerHTML = `<code>-${index + 1}</code><code>${hex(item.pc)}</code><span></span><code>AF ${hex(item.af)} BC ${hex(item.bc)} DE ${hex(item.de)} HL ${hex(item.hl)} SP ${hex(item.sp)}</code>`;
    row.children[2].textContent = instruction?.text || "";
    row.addEventListener("click", () => { followPC = false; document.querySelector("#follow-pc").classList.remove("active"); disassemblyRenderStart = -1; renderDisassembly(item.pc, api.getState().pc, true); historyDialog.close(); });
    return row;
  }));
}
document.querySelector("#show-history").addEventListener("click", () => { renderHistory(); historyDialog.showModal(); });
document.querySelector("#clear-history").addEventListener("click", () => { bridge()?.historyClear(); renderHistory(); });

let watches = [];
try { watches = JSON.parse(localStorage.getItem("bluepixel-debug-watches") || "[]"); } catch { watches = []; }
function saveWatches() { localStorage.setItem("bluepixel-debug-watches", JSON.stringify(watches)); }
function watchValue(watch) {
  const api = bridge(); const answer = api?.evaluate(watch.expression);
  if (!answer?.ok) return answer?.error || "?";
  const value = Number(answer.value), address = value & 0xFFFF;
  if (watch.format === "decimal") return String(value);
  if (watch.format === "binary") return (value & 0xFFFF).toString(2).padStart((value & ~0xFF) ? 16 : 8, "0");
  if (watch.format === "byte") { const v = api.readMemory(address, 1)[0]; return `${hex(v, 2)}  ${v}`; }
  if (watch.format === "word") { const b = api.readMemory(address, 2); const v = b[0] | (b[1] << 8); return `${hex(v)}  ${v}`; }
  if (watch.format === "bytes") return api.readMemory(address, 8).map(v => v.toString(16).padStart(2, "0")).join(" ").toUpperCase();
  if (watch.format === "text") return api.readMemory(address, 16).map(v => v >= 32 && v < 127 ? String.fromCharCode(v) : ".").join("");
  return hex(value, (value & ~0xFF) ? 4 : 2);
}
function renderWatches() {
  document.querySelector("#watch-list").replaceChildren(...watches.map((watch, index) => {
    const row = document.createElement("div"); row.className = "watch-row";
    const expr = document.createElement("code"); expr.textContent = watch.expression;
    const fmt = document.createElement("span"); fmt.textContent = watch.format;
    const value = document.createElement("code"); value.textContent = watchValue(watch);
    const remove = document.createElement("button"); remove.textContent = "Remove"; remove.addEventListener("click", () => { watches.splice(index, 1); saveWatches(); renderWatches(); });
    row.append(expr, fmt, value, remove); return row;
  }));
}
document.querySelector("#show-watch").addEventListener("click", () => { renderWatches(); document.querySelector("#watch-dialog").showModal(); });
document.querySelector("#watch-form").addEventListener("submit", event => { event.preventDefault(); const expression = document.querySelector("#watch-expression").value.trim(); if (!expression) return; watches.push({ expression, format: document.querySelector("#watch-format").value }); saveWatches(); document.querySelector("#watch-expression").value = ""; renderWatches(); });

let logShown = 0;
function pollLog() {
  const output = document.querySelector("#log-output");
  if (!document.querySelector("#log-dialog").open) return;
  const result = bridge()?.getLog(logShown); if (!result) return;
  if (result.first > logShown) output.textContent += `… ${result.first - logShown} lines skipped …\n`;
  if (result.lines.length) output.textContent += result.lines.join("\n") + "\n";
  logShown = result.total; output.scrollTop = output.scrollHeight;
}
document.querySelector("#show-log").addEventListener("click", () => { document.querySelector("#log-dialog").showModal(); pollLog(); });
document.querySelector("#clear-log").addEventListener("click", () => { bridge()?.clearLog(); logShown = 0; document.querySelector("#log-output").textContent = ""; });
setInterval(() => { pollLog(); if (document.querySelector("#watch-dialog").open) renderWatches(); }, 300);
document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => document.querySelector(`#${button.dataset.close}`).close()));

// ---- Find Graphics ----
const gfxDialog = document.querySelector("#graphics-dialog");
const gfxCanvas = document.querySelector("#gfx-canvas");
const gfxView = document.querySelector("#gfx-view");
const gfxInfo = document.querySelector("#gfx-info");
const gfxField = id => document.querySelector(`#gfx-${id}`);
let gfxPicture = null, gfxAddress = 0xC000;

function gfxContext() {
  const symbolMap = new Map(symbols.map(symbol => [symbol.name, symbol.address]));
  let registers = null;   // read only when the address actually names a register
  return { symbols: symbolMap, registers: new Proxy({}, { get: (_, name) => (registers ??= bridge()?.getState().registers || {})[name] }) };
}
function gfxParams() {
  return {
    address: gfxAddress, mode: gfxField("mode").value, widthBytes: gfxField("width").value, height: gfxField("height").value,
    frames: gfxField("frames").value, cols: gfxField("cols").value, stride: gfxField("stride").value,
    interleaved: gfxField("encoding").value === "screen",
  };
}
function gfxInfoText() {
  const layout = gfxPicture?.layout;
  return layout ? `Address: ${hex(layout.address).slice(1)}   ${layout.w} x ${layout.height} pixels per frame, ${layout.frames} frame${layout.frames === 1 ? "" : "s"}` : "";
}
function renderGfx() {
  const api = bridge();
  if (!api || !gfxDialog.open) return;
  const typed = parseAddress(gfxField("address").value, gfxContext());
  if (typed === null) { gfxInfo.textContent = "Unknown address: use hex, a symbol, a register or symbol+offset."; return; }
  gfxAddress = typed;
  let palette;
  try { palette = gfxField("colours").value === "grey" ? greyPalette(Number(gfxField("mode").value)) : api.getPalette().colors; }
  catch (error) { gfxInfo.textContent = `Could not read the palette: ${error.message}`; return; }
  try { gfxPicture = renderGraphics(gfxParams(), (start, count) => api.readMemory(start, count), palette); }
  catch (error) { gfxInfo.textContent = error.message; return; }
  const { layout, rgba } = gfxPicture, zoom = Number(gfxField("zoom").value);
  if (gfxCanvas.width !== layout.width || gfxCanvas.height !== layout.imageHeight) { gfxCanvas.width = layout.width; gfxCanvas.height = layout.imageHeight; }
  gfxCanvas.style.width = `${layout.width * zoom}px`; gfxCanvas.style.height = `${layout.imageHeight * zoom}px`;
  gfxCanvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), layout.width, layout.imageHeight), 0, 0);
  if (!gfxCanvas.matches(":hover")) gfxInfo.textContent = gfxInfoText();
}
function gfxMove(delta) {
  gfxAddress = (gfxAddress + delta + 0x10000) & 0xFFFF;
  gfxField("address").value = gfxAddress.toString(16).toUpperCase().padStart(4, "0");
  renderGfx();
}
document.querySelector("#show-graphics").addEventListener("click", () => { if (!gfxDialog.open) gfxDialog.show(); renderGfx(); gfxView.focus(); });
document.querySelector("#close-graphics").addEventListener("click", () => gfxDialog.close());
document.querySelector("#graphics-form").addEventListener("submit", event => { event.preventDefault(); renderGfx(); });
for (const id of ["mode", "width", "height", "frames", "cols", "stride", "encoding", "zoom", "colours"]) gfxField(id).addEventListener("change", renderGfx);
gfxView.addEventListener("wheel", event => {
  event.preventDefault();
  const rows = Math.sign(event.deltaY) * Math.max(1, Math.round(Math.abs(event.deltaY) / (event.deltaMode === 0 ? 40 : 1)));
  gfxMove(rows * (gfxPicture?.layout.widthBytes ?? 1));
}, { passive: false });
gfxView.addEventListener("keydown", event => {
  const layout = gfxPicture?.layout; if (!layout) return;
  const page = layout.widthBytes * layout.height * (event.shiftKey ? layout.frames : 1);
  const moves = { ArrowUp: -layout.widthBytes, ArrowDown: layout.widthBytes, ArrowLeft: -1, ArrowRight: 1, PageUp: -page, PageDown: page };
  if (event.key in moves) { event.preventDefault(); gfxMove(moves[event.key]); }
});
gfxCanvas.addEventListener("mousemove", event => {
  if (!gfxPicture) return;
  const rect = gfxCanvas.getBoundingClientRect(), zoom = Number(gfxField("zoom").value);
  const info = pixelInfo(gfxPicture, (event.clientX - rect.left) / zoom, (event.clientY - rect.top) / zoom);
  if (!info) { gfxInfo.textContent = gfxInfoText(); return; }
  const value = bridge()?.readMemory(info.address, 1)[0] ?? 0;
  const names = symbolsAtAddress.get(info.address);
  gfxInfo.textContent = `Frame ${info.frame}  x=${info.x} y=${info.y}   ${hex(info.address).slice(1)} = ${value.toString(16).toUpperCase().padStart(2, "0")}   pen ${info.pen}${names ? "   " + names.join(", ") : ""}`;
});
gfxCanvas.addEventListener("mouseleave", () => { gfxInfo.textContent = gfxInfoText(); });
function gfxPngCanvas() {
  const zoom = Number(gfxField("zoom").value), out = document.createElement("canvas");
  out.width = gfxCanvas.width * zoom; out.height = gfxCanvas.height * zoom;
  const context = out.getContext("2d"); context.imageSmoothingEnabled = false;
  context.drawImage(gfxCanvas, 0, 0, out.width, out.height);
  return out;
}
document.querySelector("#gfx-export").addEventListener("click", () => {
  if (!gfxPicture) return;
  gfxPngCanvas().toBlob(blob => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob); link.download = `graphics_${gfxAddress.toString(16).toUpperCase().padStart(4, "0")}.png`;
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, "image/png");
});
document.querySelector("#gfx-copy").addEventListener("click", () => {
  if (!gfxPicture || !navigator.clipboard?.write) { status.textContent = "This browser cannot copy images; use Export PNG."; return; }
  gfxPngCanvas().toBlob(blob => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
    .then(() => { status.textContent = "Image copied."; }, error => { status.textContent = `Could not copy the image: ${error.message}`; }), "image/png");
});
document.querySelector("#gfx-mark").addEventListener("click", () => {
  if (!gfxPicture) return;
  const start = gfxPicture.layout.address, end = lastAddress(gfxPicture.layout);
  if (end < start) { status.textContent = "The range wraps past FFFF; mark it in two parts."; return; }
  bridge()?.markData(start, end);
  status.textContent = `Marked ${hex(start)}–${hex(end)} as data.`;
  disassemblyRenderStart = -1; renderDisassembly(disassemblyStart ?? start, Number(bridge()?.getState().pc) & 0xFFFF);
});
setInterval(() => { if (gfxDialog.open && gfxField("live").checked) renderGfx(); }, 100);

window.addEventListener("beforeunload", () => bridge()?.windowClosed());
refreshSymbols();
render();
setInterval(render, 250);
