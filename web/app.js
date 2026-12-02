import createBluePixelCore from "./bluepixel-capi.js";
import { createBluePixelApi } from "./capi-rpc-client.js";
import { AmsdosDisc } from "./amsdos.js";
import { applySavedFiles, createDiscWatcher, discKey, openFileStore } from "./persist.js";
import { parseLaunchParams, runAutoload } from "./autoload.js";

const canvas = document.querySelector("#screen");
const screenWrap = document.querySelector(".screen-wrap");
const touchControls = document.querySelector("#touch-controls");
const ctx = canvas.getContext("2d", { alpha: false });
const image = ctx.createImageData(canvas.width, canvas.height);
const imageWords = new Uint32Array(image.data.buffer);
const isLittleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const status = document.querySelector("#status");
const hint = document.querySelector("#screen-hint");
const runButton = document.querySelector("#run");
const resetButton = document.querySelector("#reset");
const soundButton = document.querySelector("#sound");
const saveSnapshotButton = document.querySelector("#save-snapshot");
const saveDiskButtons = [document.querySelector("#save-disc-a"), document.querySelector("#save-disc-b")];
const typeButton = document.querySelector("#type");
let menuOpen = false;
let activeMenu = 1;
let menuStack = [];
let menuLayouts = [];
let menuBarLayouts = [];
let typeEntry = false;
let typeBuffer = "";
let soundEnabled = true;
let menuTipTimer;
let debuggerWindow = null;
const menuTip = document.querySelector("#menu-tip");
const joystickSources = new Map();
function readPreference(key, fallback) {
  try { return localStorage.getItem(`bluepixel-${key}`) ?? fallback; }
  catch { return fallback; }
}
function writePreference(key, value) {
  try { localStorage.setItem(`bluepixel-${key}`, String(value)); }
  catch { /* Preferences are optional when browser storage is unavailable. */ }
}
let displayMonitor = Number(readPreference("monitor", "0"));
if (![0, 1, 2].includes(displayMonitor)) displayMonitor = 0;
let displayWidth = Number(readPreference("screen-width", "720"));
if (![540, 720, 960].includes(displayWidth)) displayWidth = 720;
let displayScanlines = Number(readPreference("scanlines", "1"));
if (![0, 1, 2].includes(displayScanlines)) displayScanlines = 1;
let emulationSpeed = Number(readPreference("speed", "1"));
if (![0.5, 1, 2, 5].includes(emulationSpeed)) emulationSpeed = 1;
// Touch joystick: on by default only where touch is the main input (phones, tablets). A laptop with a
// touch screen or a precision touchpad reports maxTouchPoints > 0 but still has a mouse, so that is not
// enough. The user's choice in Settings → Controls is remembered.
const touchPreference = readPreference("touch", "");
let touchControlsEnabled = touchPreference === "1" ? true : touchPreference === "0" ? false
  : matchMedia("(hover: none) and (pointer: coarse)").matches;
let amxPointerLock = readPreference("amx-pointer-lock", "0") === "1";
const VOLUME_LEVELS = [0.25, 0.5, 0.75, 1];
let volume = Number(readPreference("volume", "1"));
if (!VOLUME_LEVELS.includes(volume)) volume = 1;
let audioGain;
const advancedDefaults = { crtc_type: 0, ram_kb: 128, plus: false, plus_ppi: false, fast_disc: true, turbo: false,
  four_drives: false, amdrum: false, digiblaster: false, multiface: false, joystick: true, amx: false,
  linear_palette: false, sample_rate: 44100, stereo: true, disc_sound: false, tape_sound: true,
  enable_32_roms: false, refresh_50hz: true };
let advancedConfig = advancedDefaults;
try { advancedConfig = { ...advancedDefaults, ...JSON.parse(readPreference("advanced-config", "{}")) }; }
catch { advancedConfig = advancedDefaults; }

function applyAdvancedConfig(changes) {
  advancedConfig = core.configure({ ...changes });
  writePreference("advanced-config", JSON.stringify(advancedConfig));
  updateAmxPresentation();
  status.textContent = "Advanced machine configuration applied.";
}

function updateAmxPresentation() {
  screenWrap.classList.toggle("amx-active", advancedConfig.amx);
  if (!advancedConfig.amx) {
    amxRemainderX = 0;
    amxRemainderY = 0;
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
  }
}

function setAmxPointerLock(enabled) {
  amxPointerLock = enabled;
  writePreference("amx-pointer-lock", enabled ? 1 : 0);
  if (!enabled && document.pointerLockElement === canvas) document.exitPointerLock?.();
  status.textContent = `AMX pointer lock ${enabled ? "enabled" : "disabled"}.`;
}

function configToggle(label, key) {
  return menuItem(`${label}${advancedConfig[key] ? "  ✓" : ""}`, () => applyAdvancedConfig({ [key]: !advancedConfig[key] }));
}

function closeMenu() {
  menuOpen = false;
  typeEntry = false;
  hint.hidden = running || hasSnapshot;
  drawFrame();
}

function showMenuTip() {
  menuTip.hidden = false;
  clearTimeout(menuTipTimer);
  menuTipTimer = setTimeout(() => { menuTip.hidden = true; }, 2600);
}

function menuItem(label, action, options = {}) {
  return { label, action, disabled: Boolean(options.disabled), stayOpen: Boolean(options.stayOpen) };
}

function menuBranch(label, items) {
  return { label, items };
}

function romItems(select) {
  return [...select.options].map(option => menuItem(
    `${option.textContent}${option.value === select.value ? "  ✓" : ""}`,
    () => {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    },
  ));
}

function menuGroups() {
  const diskInputs = [document.querySelector("#disk-a"), document.querySelector("#disk-b")];
  const snapshotInput = document.querySelector("#snapshot");
  const tapeInput = document.querySelector("#tape");
  const typeText = document.querySelector("#type-text");
  return [
    { label: "BluePixel", items: [menuItem("About BluePixel CPC", () => { status.textContent = "BluePixel — Amstrad CPC 6128 emulator."; })] },
    { label: "File", items: [
      menuItem("Insert Disc Image in Drive A…  F1", () => diskInputs[0].click()),
      ...[0, 1].map(drive => menuBranch(`Drive ${drive === 0 ? "A" : "B"}:`, [
        menuItem("Insert Disc Image…", () => diskInputs[drive].click()),
        menuItem("Download Changed Disc…", () => saveDiskButtons[drive].click(), { disabled: saveDiskButtons[drive].disabled }),
        ...(drive === 0 ? [menuItem("Forget Saved Files", forgetSavedFiles, { disabled: !savedDisc })] : []),
      ])),
      menuBranch("Tape", [
        menuItem("Insert Tape…", () => tapeInput.click()),
        menuItem(core?.tapePlaying() ? "Stop Tape" : "Play Tape", () => setTapePlaying(!core.tapePlaying()), { disabled: !loadedTapeName }),
        menuItem("Rewind Tape", rewindTape, { disabled: !loadedTapeName }),
        menuItem("Remove Tape", removeTape, { disabled: !loadedTapeName }),
        menuItem(loadedTapeName ? `Loaded: ${loadedTapeName}` : "No tape loaded", () => {}, { disabled: true }),
      ]),
      menuItem("Load Snapshot…", () => snapshotInput.click()),
      menuItem("Save Snapshot…", () => saveSnapshotButton.click(), { disabled: saveSnapshotButton.disabled }),
      menuItem("Save Screenshot…", saveScreenshot),
      menuItem("Auto Type…", () => { typeEntry = true; typeBuffer = typeText.value || ""; }, { stayOpen: true }),
    ] },
    { label: "Settings", items: [
      menuBranch("Memory", [
        menuBranch("Operating System ROM", romItems(document.querySelector("#os-rom"))),
        menuBranch("BASIC ROM", romItems(document.querySelector("#basic-rom"))),
        menuBranch("Disk ROM", romItems(document.querySelector("#amsdos-rom"))),
      ]),
      menuBranch("Machine", [
        menuItem(running ? "Pause" : "Resume", () => runButton.click()),
        menuItem("Reset", () => resetButton.click()),
        menuItem(document.fullscreenElement === screenWrap ? "Exit Full Screen" : "Full Screen", toggleFullScreen),
      ]),
      menuBranch("Display", [
        menuBranch("Monitor", [
          ...["Colour", "Green", "Greyscale"].map((name, mode) => menuItem(`${name}${displayMonitor === mode ? "  ✓" : ""}`, () => setMonitorMode(mode))),
        ]),
        menuBranch("Scanlines", [
          ...["Off", "Soft (PAL)", "Hard"].map((name, level) => menuItem(`${name}${displayScanlines === level ? "  ✓" : ""}`, () => setScanlinesLevel(level))),
        ]),
        menuBranch("Screen Size", [
          ...[[540, "Small"], [720, "Medium"], [960, "Large"]].map(([width, name]) => menuItem(`${name}${displayWidth === width ? "  ✓" : ""}`, () => setDisplaySize(width))),
        ]),
        menuBranch("Emulation Speed", [
          ...[[0.5, "50%"], [1, "100%"], [2, "200%"], [5, "500%"]].map(([speed, name]) => menuItem(`${name}${emulationSpeed === speed ? "  ✓" : ""}`, () => setEmulationSpeed(speed))),
        ]),
      ]),
      menuBranch("Sound", [
        menuItem(`Sound On${soundEnabled ? "  ✓" : ""}`, () => setSoundEnabled(true)),
        menuItem(`Sound Off${soundEnabled ? "" : "  ✓"}`, () => setSoundEnabled(false)),
        menuBranch("Volume", VOLUME_LEVELS.map(level => menuItem(`${level * 100}%${volume === level ? "  ✓" : ""}`, () => setVolume(level)))),
      ]),
      menuBranch("Controls", [
        menuItem(`Touch Joystick ${touchControlsEnabled ? "On  ✓" : "Off"}`, () => { setTouchControlsEnabled(!touchControlsEnabled); writePreference("touch", touchControlsEnabled ? 1 : 0); }),
        configToggle("AMX Mouse", "amx"),
        menuItem(`AMX Pointer Lock ${amxPointerLock ? "On  ✓" : "Off"}`, () => setAmxPointerLock(!amxPointerLock), { disabled: !advancedConfig.amx }),
        menuItem(`Gamepad: ${navigator.getGamepads?.().some(Boolean) ? "Connected" : "Not connected"}`, () => {
          status.textContent = navigator.getGamepads?.().some(Boolean)
            ? "Gamepad connected. Use the D-pad or left stick; A/B are fire buttons."
            : "Connect a standard gamepad, then press a button to use it.";
        }),
      ]),
      menuBranch("Advanced", [
        menuBranch("CRTC Type", [0, 1, 2, 3, 4].map(value => menuItem(`Type ${value}${advancedConfig.crtc_type === value ? "  ✓" : ""}`, () => applyAdvancedConfig({ crtc_type: value })))),
        menuBranch("RAM", [64, 128, 320, 576].map(value => menuItem(`${value} KB${advancedConfig.ram_kb === value ? "  ✓" : ""}`, () => applyAdvancedConfig({ ram_kb: value })))),
        configToggle("Amstrad Plus", "plus"), configToggle("Plus PPI", "plus_ppi"),
        configToggle("Fast Disc", "fast_disc"), configToggle("Turbo CPU", "turbo"),
        configToggle("Four Drives", "four_drives"),
        configToggle("AMDrum", "amdrum"), configToggle("Digiblaster", "digiblaster"),
        configToggle("Multiface II", "multiface"), configToggle("Joystick", "joystick"),
        configToggle("Linear Palette", "linear_palette"), configToggle("Stereo", "stereo"),
        configToggle("Disc Sounds", "disc_sound"), configToggle("Tape Sounds", "tape_sound"),
        configToggle("32 ROM Slots", "enable_32_roms"), configToggle("50 Hz Refresh", "refresh_50hz"),
      ]),
    ] },
    { label: "Debug", items: [
      menuItem(debuggerWindow && !debuggerWindow.closed ? "Focus Debugger" : "Open Debugger…", openDebuggerWindow),
      menuItem(running ? "Pause" : "Continue", () => runButton.click()),
      menuItem("Step Into", () => {
        if (openDebuggerWindow()) window.bluePixelDebugger.stepInto();
      }),
    ] },
    { label: "Help", items: [
      menuItem("Controls", () => { status.textContent = "Keyboard: arrows move, Ctrl/Alt fire. Gamepad: D-pad or left stick, A/B fire. Touch: use the on-screen joystick."; }),
    ] },
  ];
}

function setActiveMenu(index) {
  const groups = menuGroups();
  activeMenu = (index + groups.length) % groups.length;
  menuStack = [{ title: groups[activeMenu].label, items: groups[activeMenu].items, selected: 0 }];
}

function openMenu() {
  menuOpen = true;
  setActiveMenu(activeMenu);
  hint.hidden = true;
  clearTimeout(menuTipTimer);
  menuTip.hidden = true;
  drawFrame();
}

menuTip.addEventListener("click", event => {
  event.stopPropagation();
  openMenu();
  canvas.focus();
});

function activateMenuEntry(entry) {
  if (!entry || entry.disabled) return;
  if (entry.items) {
    menuStack.push({ title: entry.label, items: entry.items, selected: 0 });
    return;
  }
  entry.action?.();
  if (!entry.stayOpen) closeMenu();
}

function handleMenuKey(event) {
  if (!menuOpen) return false;
  if (typeEntry) {
    if (event.code === "Escape") { typeEntry = false; typeBuffer = ""; }
    else if (event.code === "Enter") {
      if (typeBuffer) {
        const bytes = new TextEncoder().encode(typeBuffer + "\0");
        transfer(bytes, ptr => core.typeText(ptr));
      }
      typeEntry = false;
      typeBuffer = "";
    } else if (event.code === "Backspace") typeBuffer = typeBuffer.slice(0, -1);
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) typeBuffer += event.key;
    return true;
  }
  const current = menuStack.at(-1);
  if (event.code === "Escape") {
    if (menuStack.length > 1) menuStack.pop();
    else closeMenu();
  } else if (menuStack.length > 1 && event.code === "ArrowLeft") menuStack.pop();
  else if (menuStack.length === 1 && event.code === "ArrowLeft") setActiveMenu(activeMenu - 1);
  else if (menuStack.length === 1 && event.code === "ArrowRight") setActiveMenu(activeMenu + 1);
  else if (event.code === "ArrowDown") current.selected = (current.selected + 1) % current.items.length;
  else if (event.code === "ArrowUp") current.selected = (current.selected + current.items.length - 1) % current.items.length;
  else if (event.code === "ArrowRight" || event.code === "Enter") activateMenuEntry(current.items[current.selected]);
  return true;
}

window.addEventListener("keydown", event => {
  if (event.code === "F1" && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    document.querySelector("#disk-a").click();
    return;
  }
  if (event.code === "F7") {
    event.preventDefault();
    if (menuOpen) closeMenu();
    openDebuggerWindow();
    return;
  }
  if (soundEnabled) resumeAudio();
  if (event.code === "F10") {
    event.preventDefault();
    if (menuOpen) closeMenu(); else openMenu();
    canvas.focus();
    return;
  }
  if (handleMenuKey(event)) {
    event.preventDefault();
    event.stopImmediatePropagation();
    drawFrame();
  }
});

canvas.addEventListener("click", event => {
  if (advancedConfig.amx && !menuOpen) {
    canvas.focus();
    return;
  }
  if (!menuOpen) {
    showMenuTip();
    if (!running) openMenu();
    canvas.focus();
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * canvas.width / rect.width;
  const y = (event.clientY - rect.top) * canvas.height / rect.height;
  const barItem = menuBarLayouts.find(item => x >= item.x && x <= item.x + item.width && y >= 8 && y <= 36);
  if (barItem) {
    setActiveMenu(barItem.index);
    drawFrame();
    return;
  }
  const layout = menuLayouts[0];
  const frame = menuStack.at(-1);
  if (layout && x >= layout.x && x <= layout.x + layout.width && y >= layout.rowTop) {
    const index = Math.floor((y - layout.rowTop) / layout.rowHeight);
    if (index >= 0 && index < frame.items.length) {
      frame.selected = index;
      activateMenuEntry(frame.items[index]);
      drawFrame();
      return;
    }
  }
  closeMenu();
});
let core;
let running = false;
let clearHintAfterFrame = false;
let lastTime = 0;
let frameDebt = 0;
let hasOS = false;
let hasBasic = false;
// ?machine=464|664|6128 (default 6128): chosen once, before the ROMs load. The disk ROM stays (a 464 or 664 with a
// DDI-1 interface reads discs too).
const playerToken = document.querySelector('meta[name="bluepixel-player"]')?.content || new URLSearchParams(location.search).get("player");
const playerMachine = document.querySelector('meta[name="bluepixel-machine"]')?.content;
const launchParams = parseLaunchParams(playerMachine ? `?machine=${encodeURIComponent(playerMachine)}` : location.search, location.href);
const machineName = `CPC ${launchParams.machine}`;
const MACHINE_ROMS = { 464: ["OS464.ROM", "BASIC1-0.ROM"], 664: ["OS664.ROM", "BASIC664.ROM"], 6128: ["OS6128.ROM", "BASIC1-1.ROM"] };
let hasSnapshot = false;
let currentSnapshotName = "";
const loadedROMs = { os: null, basic: null, amsdos: null };
const currentDiskNames = ["bluepixel-a.dsk", "bluepixel-b.dsk"];
let loadedTapeName = "";
let audioContext;
let audioNode;
let audioPtr;
let pressed = new Map();
let audioConnected = false;
let amxButtons = 0;
let amxRemainderX = 0;
let amxRemainderY = 0;
let debugScreenView = "normal";

try {
  core = await createBluePixelApi(createBluePixelCore);
  if (!core.initialize()) throw new Error("Could not allocate the CPC machine.");
  core.setMonitor(displayMonitor);
  core.setScanlines(displayScanlines);
  screenWrap.style.maxWidth = `${displayWidth}px`;
  try { initializeAudioGraph(); }
  catch (error) { soundEnabled = false; soundButton.textContent = "Sound Off"; console.warn(error.message); }
  status.textContent = `Loading the ${machineName} ROM set…`;
} catch (error) {
  status.textContent = `Could not start WebAssembly: ${error.message}`;
  throw error;
}

document.addEventListener("mousemove", event => {
  if (!advancedConfig.amx || (document.pointerLockElement !== canvas && event.target !== canvas)) return;
  const rect = canvas.getBoundingClientRect();
  // The framebuffer is doubled; a little extra reduction matches common AMX software better.
  const scaledX = event.movementX * canvas.width / (rect.width * 2.5) + amxRemainderX;
  const scaledY = event.movementY * canvas.height / (rect.height * 2.5) + amxRemainderY;
  const dx = Math.trunc(scaledX), dy = Math.trunc(scaledY);
  amxRemainderX = scaledX - dx; amxRemainderY = scaledY - dy;
  if (dx || dy) core.amxMouse(Math.max(-32768, Math.min(32767, dx)), Math.max(-32768, Math.min(32767, dy)), amxButtons);
});
canvas.addEventListener("mousedown", event => {
  if (!advancedConfig.amx || menuOpen || event.button > 2) return;
  event.preventDefault();
  if (amxPointerLock && document.pointerLockElement !== canvas) {
    const request = canvas.requestPointerLock?.();
    request?.catch(() => { status.textContent = "The browser did not allow AMX pointer lock."; });
  }
  amxButtons |= event.button === 2 ? 2 : 1;
  core.amxMouse(0, 0, amxButtons);
});
canvas.addEventListener("mouseup", event => {
  if (!advancedConfig.amx || menuOpen || event.button > 2) return;
  event.preventDefault();
  amxButtons &= ~(event.button === 2 ? 2 : 1);
  core.amxMouse(0, 0, amxButtons);
});
canvas.addEventListener("contextmenu", event => { if (advancedConfig.amx) event.preventDefault(); });

function transfer(bytes, action) {
  const ptr = core._malloc(bytes.byteLength);
  if (!ptr) throw new Error("Not enough memory to load this file.");
  try {
    core.HEAPU8.set(bytes, ptr);
    return action(ptr, bytes.byteLength);
  } finally {
    core._free(ptr);
  }
}

function updateReady(message) {
  const ready = (hasOS && hasBasic) || hasSnapshot;
  runButton.disabled = !ready;
  resetButton.disabled = !ready;
  soundButton.disabled = !ready;
  typeButton.disabled = !ready;
  saveSnapshotButton.disabled = !ready;
  if (ready) {
    status.textContent = "Ready. Click the screen and use your keyboard.";
  } else if (message) {
    hint.hidden = false;
    status.textContent = message;
  }
}

async function installROM(input, slot, key, bytes, name) {
  const ok = bytes ? transfer(bytes, (ptr, size) => core.loadRom(slot, ptr, size)) : core.loadRom(slot, 0, 0);
  if (!ok) throw new Error("The ROM could not be loaded.");
  if (key === "os") hasOS = Boolean(bytes);
  if (key === "basic") hasBasic = Boolean(bytes);
  loadedROMs[key] = name;
  if ((key === "os" || key === "basic") && hasOS && hasBasic) core.reset();
  status.textContent = bytes ? `${name} loaded.` : "Disk ROM removed.";
  updateReady();
}

async function loadROMFromFolder(input, slot, key) {
  const name = input.value;
  try {
    if (!name && key === "amsdos") {
      await installROM(input, slot, key, null, "");
      return true;
    }
    const response = await fetch(new URL(`./roms/${encodeURIComponent(name)}`, import.meta.url));
    if (!response.ok) throw new Error(`${name} was not found in the bundled ROM folder.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await installROM(input, slot, key, bytes, name);
    return true;
  } catch (error) {
    status.textContent = `ROM error: ${error.message}`;
    if (loadedROMs[key] !== null) input.value = loadedROMs[key];
    return false;
  }
}

const osROM = document.querySelector("#os-rom");
const basicROM = document.querySelector("#basic-rom");
const amsdosROM = document.querySelector("#amsdos-rom");
osROM.addEventListener("change", () => loadROMFromFolder(osROM, -1, "os"));
basicROM.addEventListener("change", () => loadROMFromFolder(basicROM, 0, "basic"));
amsdosROM.addEventListener("change", () => loadROMFromFolder(amsdosROM, 7, "amsdos"));

async function loadDefaultROMs() {
  if (launchParams.machine !== "6128") {
    if (!core.setModel(launchParams.machine)) throw new Error(`Could not switch to the ${machineName}.`);
    [osROM.value, basicROM.value] = MACHINE_ROMS[launchParams.machine];
  }
  advancedConfig = core.configure(advancedConfig);
  updateAmxPresentation();
  const results = await Promise.all([
    loadROMFromFolder(osROM, -1, "os"),
    loadROMFromFolder(basicROM, 0, "basic"),
    loadROMFromFolder(amsdosROM, 7, "amsdos"),
  ]);
  if (!hasOS || !hasBasic) {
    hint.textContent = `Could not load the ${machineName} ROMs. Open Settings → Memory to choose a ROM.`;
    updateReady(`Required ${machineName} ROMs could not be loaded.`);
    return;
  }
  running = true;
  runButton.textContent = "Pause";
  clearHintAfterFrame = true;
  status.textContent = results[2] ? `${machineName} ROM set loaded. Running.` : `${machineName} is running without the optional disk ROM.`;
  await startFromUrl();
  if (playerToken && parent !== window) postPlayer("bluepixel:ready", { version: "0.1.0" });
}
loadDefaultROMs().catch(error => {
  postPlayer("bluepixel:error", { message: error.message });
  console.error(error);
});

function postPlayer(type, details = {}) {
  if (playerToken && parent !== window) parent.postMessage({ type, token: playerToken, ...details }, "*");
}

function playerState() {
  return { running, sound: soundEnabled && audioContext?.state !== "suspended" };
}

async function startFromPlayer(message) {
  if (!(message.disk instanceof ArrayBuffer)) throw new Error("The player did not provide a valid DSK.");
  const command = typeof message.command === "string" ? message.command.replace(/[\r\n]+$/, "") : "";
  if (command.length > 200 || /[\x00-\x1F\x7F]/.test(command)) throw new Error("The start command is not valid.");
  const warp = Number.isInteger(message.warp) ? Math.max(0, Math.min(message.warp, 3000)) : 0;
  let bytes = new Uint8Array(message.disk);
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new Error("The DSK is empty or larger than 8 MB.");
  const source = typeof message.source === "string" ? message.source : `player:${message.name || "game.dsk"}`;
  let originalFiles = null;
  let key = null;
  try {
    originalFiles = new AmsdosDisc(bytes).files();
    key = discKey(new URL(source, location.href));
    const saved = await fileStore.get(key);
    bytes = applySavedFiles(bytes, saved).image;
  } catch { originalFiles = null; key = null; }
  running = false;
  if (!transfer(bytes, (ptr, size) => core.loadDisc(0, ptr, size, message.name || "game.dsk"))) {
    throw new Error("This is not a supported DSK image.");
  }
  currentDiskNames[0] = message.name || "game.dsk";
  saveDiskButtons[0].disabled = false;
  if (key && originalFiles) watchSavedFiles(key, originalFiles, bytes);
  let remaining = warp;
  if (command) {
    const boot = 150;
    for (let i = 0; i < boot; i++) core.runFrame();
    remaining = Math.max(0, remaining - boot);
    const text = new TextEncoder().encode(command + "\n\0");
    transfer(text, ptr => core.typeText(ptr));
  }
  for (let i = 0; i < remaining; i++) core.runFrame();
  drawFrame();
  running = true;
  runButton.textContent = "Pause";
  clearHintAfterFrame = true;
  lastTime = 0;
  frameDebt = 0;
  await setSoundEnabled(true);
  canvas.focus();
  postPlayer("bluepixel:started");
  postPlayer("bluepixel:state", playerState());
}

window.addEventListener("message", async event => {
  if (!playerToken || event.source !== parent || event.data?.token !== playerToken) return;
  try {
    if (event.data.type === "bluepixel:init") await startFromPlayer(event.data);
    else if (event.data.type === "bluepixel:command") {
      if (event.data.command === "pause") await runButton.click();
      else if (event.data.command === "sound") await setSoundEnabled(!soundEnabled || audioContext?.state === "suspended");
      else if (event.data.command === "reset") resetButton.click();
      postPlayer("bluepixel:state", playerState());
    }
  } catch (error) { postPlayer("bluepixel:error", { message: error.message }); }
});

// ?disk=…&sym=…&run=…&warp=… (see web/README.md, "Carga por URL")
async function startFromUrl() {
  const params = launchParams;
  if (!params.active && !params.errors.length) return;
  const problems = [];
  let pending = null;   // saved-files set-up for the disc, until it is in the drive
  let restored = [];
  running = false;   // the animation loop must not run frames while the start-up sequence does
  try {
    const summary = await runAutoload(params, {
      async fetchBytes(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      },
      async prepareDisk(bytes, url) {
        let originalFiles;
        try { originalFiles = new AmsdosDisc(bytes).files(); }
        catch { return bytes; }   // not a DATA disc: no saved files for it
        const key = discKey(url);
        let saved = [];
        try { saved = await fileStore.get(key); }
        catch (error) { problems.push(`saved files: ${error.message}`); }
        const result = applySavedFiles(bytes, saved);
        for (const message of result.errors) problems.push(`saved files: ${message}`);
        restored = result.applied;
        pending = { key, originalFiles };
        return result.image;
      },
      insertDisk(bytes, name) {
        if (!transfer(bytes, (ptr, size) => core.loadDisc(0, ptr, size, name))) return false;
        currentDiskNames[0] = name;
        saveDiskButtons[0].disabled = false;
        if (pending) watchSavedFiles(pending.key, pending.originalFiles, bytes);
        return true;
      },
      loadSymbols: bytes => transfer(bytes, (ptr, size) => core.loadSymbols(ptr, size)),
      runFrames(count) { for (let i = 0; i < count; i++) core.runFrame(); if (count) drawFrame(); },
      typeText: text => transfer(new TextEncoder().encode(text + "\0"), ptr => core.typeText(ptr)),
      report: message => problems.push(message),
    });
    const parts = [];
    if (summary.disk) parts.push(`${currentDiskNames[0]} in drive A`);
    if (summary.symbols) parts.push(`${summary.symbols} symbols`);
    if (restored.length) parts.push(`restored ${restored.join(", ")}`);
    if (summary.typed) parts.push(`typed ${params.run}`);
    status.textContent = problems.length ? `URL start-up: ${problems.join("; ")}` : `URL start-up: ${parts.join(", ")}.`;
    if (problems.length) {
      // #status is off screen; show what failed over the CPC screen for a few seconds.
      console.warn("URL start-up:", problems.join("; "));
      hint.textContent = problems.join(" · ");
      hint.hidden = false;
      clearHintAfterFrame = false;   // otherwise the next drawn frame hides it
      setTimeout(() => { hint.hidden = true; }, 8000);
    }
  } catch (error) {
    status.textContent = `URL start-up failed: ${error.message}`;
  } finally {
    running = true;
    lastTime = 0;
    frameDebt = 0;
  }
}

[0, 1].forEach(drive => {
  const input = document.querySelector(drive === 0 ? "#disk-a" : "#disk-b");
  input.addEventListener("change", async event => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!transfer(bytes, (ptr, size) => core.loadDisc(drive, ptr, size, file.name))) {
        throw new Error("This is not a supported DSK image.");
      }
      currentDiskNames[drive] = file.name;
      saveDiskButtons[drive].disabled = false;
      if (drive === 0) stopSavedFiles();
      status.textContent = `${file.name} inserted in drive ${drive === 0 ? "A" : "B"}.`;
    } catch (error) {
      status.textContent = `Disk error: ${error.message}`;
    }
  });
});

document.querySelector("#snapshot").addEventListener("change", async event => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!transfer(bytes, (ptr, size) => core.loadSnapshot(ptr, size))) {
      throw new Error("This is not a supported SNA snapshot.");
    }
    hasSnapshot = true;
    currentSnapshotName = file.name;
    hint.hidden = true;
    updateReady();
    status.textContent = `${file.name} loaded.`;
  } catch (error) {
    status.textContent = `Snapshot error: ${error.message}`;
  }
});

document.querySelector("#tape").addEventListener("change", async event => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  let dataPtr = 0;
  let namePtr = 0;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = new TextEncoder().encode(file.name + "\0");
    dataPtr = core._malloc(bytes.byteLength);
    namePtr = core._malloc(name.byteLength);
    if (!dataPtr || !namePtr) throw new Error("Not enough memory to load this tape.");
    core.HEAPU8.set(bytes, dataPtr);
    core.HEAPU8.set(name, namePtr);
    if (!core.loadTape(dataPtr, bytes.byteLength, namePtr)) {
      throw new Error("This tape format is not supported or the file is damaged.");
    }
    loadedTapeName = file.name;
    status.textContent = `${file.name} inserted. On the CPC, type RUN"" or LOAD"" to start loading.`;
  } catch (error) {
    status.textContent = `Tape error: ${error.message}`;
  } finally {
    if (dataPtr) core._free(dataPtr);
    if (namePtr) core._free(namePtr);
    event.currentTarget.value = "";
  }
});

let debuggerMessage = "Debugger attached.";

function debugHex(value, digits = 4) {
  return `#${Number(value).toString(16).toUpperCase().padStart(digits, "0")}`;
}

function readDebugString(address, size = 160) {
  const ptr = core._malloc(size);
  if (!ptr) return "<disassembly unavailable>";
  try {
    core.HEAPU8.fill(0, ptr, ptr + size);
    const length = core.debugDisassemble(address, ptr, size);
    if (!length) return "<invalid instruction>";
    let end = ptr;
    while (end < ptr + size && core.HEAPU8[end] !== 0) end++;
    return new TextDecoder().decode(core.HEAPU8.subarray(ptr, end));
  } finally {
    core._free(ptr);
  }
}

function readDebugBytes(address, count) {
  const size = Math.max(1, Math.min(Number(count) || 1, 16));
  const ptr = core._malloc(size);
  if (!ptr) return [];
  try {
    core.debugReadMemory(address & 0xFFFF, ptr, size);
    return Array.from(core.HEAPU8.subarray(ptr, ptr + size));
  } finally { core._free(ptr); }
}

function readDebugCString(ptr, maxSize = 256) {
  if (!ptr) return "";
  let end = ptr;
  while (end < ptr + maxSize && core.HEAPU8[end] !== 0) end++;
  return new TextDecoder().decode(core.HEAPU8.subarray(ptr, end));
}

function toggleCodeBreakpoint(address) {
  core.debugToggleCodeBreakpoint(address);
  debuggerMessage = core.debugHasCodeBreakpoint(address)
    ? `Breakpoint added at ${debugHex(address)}.`
    : `Breakpoint removed from ${debugHex(address)}.`;
}

function getDebuggerState() {
  core.debugAttach();
  const registerNames = ["AF", "BC", "DE", "HL", "IX", "IY", "SP", "PC"];
  const registers = Object.fromEntries(registerNames.map((name, index) => [name, core.debugRegister(index)]));
  registers.IM = core.debugRegister(8);
  registers.IFF = core.debugRegister(9);
  registers.T = core.debugRegister(10);
  const pc = core.debugRegister(7) & 0xFFFF;
  const instructions = [];
  let address = pc;
  for (let i = 0; i < 16; i++) {
    const text = readDebugString(address);
    instructions.push({ address, text, length: core.debugInstructionLength(address), breakpoint: Boolean(core.debugHasCodeBreakpoint(address)) });
    address = (address + Math.max(1, instructions.at(-1).length)) & 0xFFFF;
  }
  const breakpointTypes = ["Code", "Read", "Write", "I/O", "Change"];
  const count = core.debugBreakpointCount();
  const breakpoints = Array.from({ length: count }, (_, ordinal) => {
    const id = core.debugBreakpointId(ordinal);
    const conditionPtr = core._malloc(160);
    let condition = "";
    if (conditionPtr) {
      core.HEAPU8.fill(0, conditionPtr, conditionPtr + 160);
      core.debugBreakpointCondition(id, conditionPtr, 160);
      condition = readDebugCString(conditionPtr, 160);
      core._free(conditionPtr);
    }
    return {
      id,
      type: breakpointTypes[core.debugBreakpointType(id)] || "Breakpoint",
      start: core.debugBreakpointStart(id),
      end: core.debugBreakpointEnd(id),
      condition,
      passCount: core.debugBreakpointPassCount(id),
      log: core.debugBreakpointLog(id),
    };
  });
  return { registers, pc, instructions, breakpoints, running, message: debuggerMessage };
}

function getDebuggerInstructions(start, count = 64, byByte = false) {
  core.debugAttach();
  const instructions = [];
  let address = Number(start) & 0xFFFF;
  for (let i = 0; i < Math.max(1, Math.min(Number(count) || 64, 256)); i++) {
    const text = readDebugString(address);
    const length = Math.max(1, core.debugInstructionLength(address));
    instructions.push({ address, text, length, bytes: readDebugBytes(address, length), breakpoint: Boolean(core.debugHasCodeBreakpoint(address)) });
    address = (address + (byByte ? 1 : length)) & 0xFFFF;
  }
  return instructions;
}

function pauseForDebugger() {
  core.debugAttach();
  core.debugPause();
  running = false;
  runButton.textContent = "Resume";
  debuggerMessage = "Paused for debugger.";
  status.textContent = debuggerMessage;
  drawFrame();
}

let paletteCache = null;
window.bluePixelDebugger = {
  getState: getDebuggerState,
  getInstructions: getDebuggerInstructions,
  pause() {
    core.debugPause(); running = false; runButton.textContent = "Resume";
    debuggerMessage = "Execution paused."; status.textContent = debuggerMessage; drawFrame();
  },
  resume() {
    core.debugResume(); running = true; runButton.textContent = "Pause"; clearHintAfterFrame = true;
    debuggerMessage = "Continuing execution."; status.textContent = debuggerMessage;
    if (audioContext?.state === "suspended") audioContext.resume();
  },
  stepInto() {
    core.debugAttach(); core.debugPause(); running = false; runButton.textContent = "Resume";
    core.debugStepInto(); debuggerMessage = "Executed one instruction."; drawFrame();
  },
  stepOver() {
    core.debugAttach(); core.debugPause(); running = false; runButton.textContent = "Resume";
    const result = core.debugStepOver();
    if (result.running) { running = true; runButton.textContent = "Pause"; debuggerMessage = "Running over the current instruction."; }
    else debuggerMessage = "Executed one instruction.";
    drawFrame();
  },
  stepOut() {
    core.debugAttach(); core.debugStepOut(); running = true; runButton.textContent = "Pause";
    debuggerMessage = "Running until the current routine returns."; status.textContent = debuggerMessage;
    if (audioContext?.state === "suspended") audioContext.resume();
  },
  setSymbol(name, address) {
    const bytes = new TextEncoder().encode(`${name}\0`);
    const ptr = core._malloc(bytes.byteLength);
    if (!ptr) return false;
    try { core.HEAPU8.set(bytes, ptr); core.debugSymbolSet(ptr, Number(address) | 0); return true; }
    finally { core._free(ptr); }
  },
  clearSymbols() { core.debugSymbolClear(); },
  getSymbols() {
    const count = core.debugSymbolCount();
    const ptr = core._malloc(48);
    if (!ptr) return [];
    try {
      return Array.from({ length: count }, (_, index) => {
        core.HEAPU8.fill(0, ptr, ptr + 48);
        core.debugSymbolName(index, ptr, 48);
        return { name: readDebugCString(ptr, 48), address: core.debugSymbolValue(index) };
      }).filter(symbol => symbol.address >= 0 && symbol.address <= 0xFFFF);
    } finally { core._free(ptr); }
  },
  getTstates() {
    const ptr = core._malloc(32);
    if (!ptr) return "0";
    try { core.debugTstates(ptr, 32); return readDebugCString(ptr, 32); }
    finally { core._free(ptr); }
  },
  resetTstates() {
    core.debugResetTstates();
    debuggerMessage = "T-state counter reset.";
    status.textContent = debuggerMessage;
  },
  getPalette() {
    const now = performance.now();   // screen.capture renders a frame: reuse the answer between the viewer's refreshes
    if (!paletteCache || now - paletteCache.time > 250) paletteCache = { time: now, value: core.debugPalette() };
    return paletteCache.value;
  },
  markData(start, end) { core.debugMarkData(Number(start) & 0xFFFF, Number(end) & 0xFFFF); },
  clearData(address) { core.debugClearData(Number(address) & 0xFFFF); },
  toggleBreakpoint: toggleCodeBreakpoint,
  addBreakpoint(address) { if (!core.debugHasCodeBreakpoint(address)) toggleCodeBreakpoint(address); },
  addMemoryBreakpoint(start, end, write) {
    const id = core.debugAddMemoryBreakpoint(start, end, write ? 1 : 0);
    debuggerMessage = id < 0 ? "Could not add memory breakpoint: check the address range." : `${write ? "Write" : "Read"} breakpoint added for ${debugHex(start)}–${debugHex(end)}.`;
    status.textContent = debuggerMessage;
    return id;
  },
  removeBreakpoint(id) {
    const type = ["code", "read", "write", "I/O", "change"][core.debugBreakpointType(id)] || "breakpoint";
    const address = core.debugBreakpointStart(id);
    core.debugRemoveBreakpoint(id);
    debuggerMessage = `Removed ${type} breakpoint at ${debugHex(address)}.`;
    status.textContent = debuggerMessage;
  },
  setBreakpointCondition(id, condition, passCount) {
    const bytes = new TextEncoder().encode(condition + "\0");
    const ptr = core._malloc(bytes.byteLength);
    if (!ptr) return { ok: false, error: "Not enough memory to apply the condition." };
    try {
      core.HEAPU8.set(bytes, ptr);
      const ok = Boolean(core.debugSetBreakpointCondition(id, ptr, passCount));
      const error = ok ? "" : readDebugCString(core.debugLastError());
      debuggerMessage = ok ? "Breakpoint condition applied." : `Condition error: ${error}`;
      status.textContent = debuggerMessage;
      return { ok, error };
    } finally { core._free(ptr); }
  },
  readMemory(start, count) {
    const size = Math.max(1, Math.min(Number(count) || 1, 4096));
    const ptr = core._malloc(size);
    if (!ptr) throw new Error("Not enough memory to read this range.");
    try {
      core.debugReadMemory(Number(start) & 0xFFFF, ptr, size);
      return Array.from(core.HEAPU8.subarray(ptr, ptr + size));
    } finally { core._free(ptr); }
  },
  writeMemory(address, value) {
    if (running) this.pause();
    core.debugWriteMemory(Number(address) & 0xFFFF, Number(value) & 0xFF);
    debuggerMessage = `Wrote ${debugHex(value, 2)} at ${debugHex(address)}.`;
    status.textContent = debuggerMessage;
  },
  historyEnable(enabled) { return core.debugHistoryEnable(enabled); },
  history(limit) { return core.debugHistory(limit); },
  historyClear() { return core.debugHistoryClear(); },
  evaluate(expression) { return core.debugEval(expression); },
  setBreakpointLog(id, message) { return core.debugSetBreakpointLog(id, message); },
  getLog(since) { return core.debugLog(since); },
  clearLog() { return core.debugLogClear(); },
  screenView(view) { debugScreenView = view; drawFrame(); return view; },
  windowClosed() { debuggerWindow = null; },
};

function openDebuggerWindow() {
  if (debuggerWindow && !debuggerWindow.closed) {
    pauseForDebugger();
    debuggerWindow.focus();
    return true;
  }
  const url = new URL("./debugger.html", import.meta.url).href;
  debuggerWindow = window.open(playerToken ? "" : url, "BluePixelDebugger", "popup=yes,width=1080,height=760,resizable=yes,scrollbars=yes");
  if (!debuggerWindow) {
    status.textContent = "The browser blocked the debugger window. Allow pop-ups for BluePixel, then press F7 again.";
    return false;
  }
  if (playerToken) {
    fetch(url).then(async response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const base = new URL("./", url).href;
      const html = (await response.text()).replace("<head>", `<head><base href="${base}">`);
      debuggerWindow.document.open();
      debuggerWindow.document.write(html);
      debuggerWindow.document.close();
    }).catch(error => {
      status.textContent = `Could not open the debugger: ${error.message}`;
      debuggerWindow?.close();
      debuggerWindow = null;
    });
  }
  pauseForDebugger();
  return true;
}

function setTapePlaying(playing) {
  core.tapePlay(playing ? 1 : 0);
  status.textContent = playing ? "Tape playback enabled. Use RUN\"\" or LOAD\"\" on the CPC." : "Tape stopped.";
  if (menuOpen) drawFrame();
}

function rewindTape() {
  core.tapeRewind();
  status.textContent = "Tape rewound.";
  if (menuOpen) drawFrame();
}

function removeTape() {
  core.tapeRemove();
  loadedTapeName = "";
  status.textContent = "Tape removed.";
  if (menuOpen) drawFrame();
}

function setMonitorMode(mode) {
  displayMonitor = mode;
  core.setMonitor(mode);
  writePreference("monitor", mode);
  status.textContent = `Monitor set to ${["colour", "green", "greyscale"][mode]}.`;
  drawFrame();
}

function setScanlinesLevel(level) {
  displayScanlines = level;
  core.setScanlines(level);
  writePreference("scanlines", level);
  status.textContent = `Scanlines set to ${["Off", "Soft (PAL)", "Hard"][level]}.`;
  drawFrame();
}

function setDisplaySize(width) {
  displayWidth = Number(width);
  screenWrap.style.maxWidth = `${displayWidth}px`;
  writePreference("screen-width", displayWidth);
  status.textContent = `Screen size set to ${displayWidth}px.`;
}

function setEmulationSpeed(speed) {
  emulationSpeed = Number(speed);
  frameDebt = 0;
  writePreference("speed", emulationSpeed);
  status.textContent = `Emulation speed set to ${Math.round(emulationSpeed * 100)}%.`;
}

runButton.addEventListener("click", async () => {
  if (running) core.debugPause();
  else if (core.debugAttached()) core.debugResume();
  running = !running;
  debuggerMessage = running ? "Emulation running." : "Execution paused.";
  runButton.textContent = running ? "Pause" : "Resume";
  status.textContent = running ? "Running" : "Paused";
  if (running) clearHintAfterFrame = true;
  if (running && audioContext?.state === "suspended") await audioContext.resume();
  canvas.focus();
});

resetButton.addEventListener("click", () => {
  core.reset();
  frameDebt = 0;
  running = true;
  clearHintAfterFrame = true;
  runButton.textContent = "Pause";
  status.textContent = "Machine restarted.";
  debuggerMessage = "Machine reset.";
  canvas.focus();
});

typeButton.addEventListener("click", () => {
  const input = document.querySelector("#type-text");
  if (!input.value) return;
  const text = new TextEncoder().encode(input.value + "\0");
  transfer(text, ptr => core.typeText(ptr));
  input.value = "";
  canvas.focus();
});

// Disc image of a drive as a Uint8Array, or null when the drive is empty.
function exportDiscBytes(drive) {
  const sizePtr = core._malloc(4);
  try {
    core.HEAPU32[sizePtr >> 2] = 0;
    const dataPtr = core.exportDisc(drive, sizePtr);
    const size = core.HEAPU32[sizePtr >> 2];
    return dataPtr && size ? core.HEAPU8.slice(dataPtr, dataPtr + size) : null;
  } finally {
    core.releaseDiscExport();
    core._free(sizePtr);
  }
}

// Saved files (web/persist.js): a disc loaded by URL is checked every SAVED_FILES_POLL_MS, and the
// files the program wrote are kept in this browser for the next visit.
const SAVED_FILES_POLL_MS = 2000;
const fileStore = openFileStore();
let savedDisc = null;   // { key, watcher, timer } while drive A holds a disc loaded by URL

function watchSavedFiles(key, originalFiles, image) {
  stopSavedFiles();
  const watcher = createDiscWatcher({
    key, originalFiles, store: fileStore,
    exportDisc: () => exportDiscBytes(0),
    report: message => { status.textContent = `Drive A: ${message}.`; },
  });
  watcher.start(image);
  const timer = setInterval(() => {
    watcher.poll().catch(error => { status.textContent = `Saved files: ${error.message}`; });
  }, SAVED_FILES_POLL_MS);
  savedDisc = { key, watcher, timer };
}

function stopSavedFiles() {
  if (savedDisc) clearInterval(savedDisc.timer);
  savedDisc = null;
}

async function forgetSavedFiles() {
  if (!savedDisc) return;
  const { key } = savedDisc;
  stopSavedFiles();   // otherwise the next write would store the files again
  try {
    await fileStore.delete(key);
    status.textContent = "Saved files forgotten. Reload the page to start from the published disc.";
  } catch (error) {
    status.textContent = `Could not forget saved files: ${error.message}`;
  }
}

function downloadDisc(drive) {
  const sizePtr = core._malloc(4);
  let dataPtr = 0;
  try {
    core.HEAPU32[sizePtr >> 2] = 0;
    dataPtr = core.exportDisc(drive, sizePtr);
    const size = core.HEAPU32[sizePtr >> 2];
    if (!dataPtr || !size) throw new Error("No disk is inserted.");
    const bytes = core.HEAPU8.slice(dataPtr, dataPtr + size);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = currentDiskNames[drive].replace(/\.dsk$/i, "") + "-bluepixel.dsk";
    link.click();
    URL.revokeObjectURL(url);
    status.textContent = `Drive ${drive === 0 ? "A" : "B"} disk image downloaded.`;
  } catch (error) {
    status.textContent = `Could not save disk: ${error.message}`;
  } finally {
    core.releaseDiscExport();
    core._free(sizePtr);
  }
}

saveDiskButtons.forEach((button, drive) => button.addEventListener("click", () => downloadDisc(drive)));

function saveScreenshot() {
  const source = document.createElement("canvas");
  source.width = canvas.width;
  source.height = canvas.height;
  source.getContext("2d").putImageData(image, 0, 0);

  const screenshot = document.createElement("canvas");
  screenshot.width = 720;
  screenshot.height = 540;
  const screenshotContext = screenshot.getContext("2d");
  screenshotContext.drawImage(source, 0, 0, screenshot.width, screenshot.height);
  screenshot.toBlob(blob => {
    if (!blob) {
      status.textContent = "Could not save the screenshot.";
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.href = url;
    link.download = `bluepixel-${timestamp}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = "Screenshot saved.";
  }, "image/png");
}

async function toggleFullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await screenWrap.requestFullscreen();
  } catch (error) {
    status.textContent = `Could not toggle full screen: ${error.message}`;
  }
}

saveSnapshotButton.addEventListener("click", () => {
  const sizePtr = core._malloc(4);
  let dataPtr = 0;
  try {
    core.HEAPU32[sizePtr >> 2] = 0;
    dataPtr = core.saveSnapshot(sizePtr);
    const size = core.HEAPU32[sizePtr >> 2];
    if (!dataPtr || !size) throw new Error("Could not create the snapshot.");
    const bytes = core.HEAPU8.slice(dataPtr, dataPtr + size);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    const baseName = currentSnapshotName.replace(/\.sna$/i, "") || "bluepixel";
    link.href = url;
    link.download = `${baseName}-bluepixel.sna`;
    link.click();
    URL.revokeObjectURL(url);
    status.textContent = "Snapshot saved.";
  } catch (error) {
    status.textContent = `Could not save snapshot: ${error.message}`;
  } finally {
    if (dataPtr) core.freeBuffer(dataPtr);
    core._free(sizePtr);
  }
});

const keyCodes = {
  KeyA: 69, KeyB: 54, KeyC: 62, KeyD: 61, KeyE: 58, KeyF: 53, KeyG: 52,
  KeyH: 44, KeyI: 35, KeyJ: 45, KeyK: 37, KeyL: 36, KeyM: 38, KeyN: 46,
  KeyO: 34, KeyP: 27, KeyQ: 67, KeyR: 50, KeyS: 60, KeyT: 51, KeyU: 42,
  KeyV: 55, KeyW: 59, KeyX: 63, KeyY: 43, KeyZ: 71,
  Digit0: 32, Digit1: 64, Digit2: 65, Digit3: 57, Digit4: 56,
  Digit5: 49, Digit6: 48, Digit7: 41, Digit8: 40, Digit9: 33,
  ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 8,
  Enter: 18, NumpadEnter: 6, Space: 47, Backspace: 79, Delete: 16,
  Escape: 66, Tab: 68, ShiftLeft: 21, ShiftRight: 21,
  ControlLeft: 23, ControlRight: 23,
  Minus: 25, Equal: 26, BracketLeft: 17, BracketRight: 19,
  Semicolon: 28, Quote: 29, Backslash: 22, Comma: 39, Period: 31, Slash: 30,
  F1: 13, F2: 14, F3: 5, F4: 20, F5: 12, F6: 4, F7: 10, F8: 11, F9: 3, F10: 15,
};
const joystickBits = { ArrowUp: 0, ArrowDown: 1, ArrowLeft: 2, ArrowRight: 3, ControlLeft: 4, ControlRight: 4, AltLeft: 5, AltRight: 5 };

function setTouchControlsEnabled(enabled) {
  touchControlsEnabled = enabled;
  screenWrap.classList.toggle("touch-controls-enabled", enabled);
  status.textContent = enabled ? "Touch joystick enabled." : "Touch joystick disabled.";
}

setTouchControlsEnabled(touchControlsEnabled);

function setJoystickSource(source, bit, down) {
  const previous = joystickSources.get(source);
  if (previous === bit && down) return;
  if (previous !== undefined) {
    const stillHeld = [...joystickSources.entries()].some(([otherSource, otherBit]) => otherSource !== source && otherBit === previous);
    joystickSources.delete(source);
    if (!stillHeld) core.joystick(previous, 0);
  }
  if (!down) return;
  const alreadyHeld = [...joystickSources.values()].includes(bit);
  joystickSources.set(source, bit);
  if (!alreadyHeld) core.joystick(bit, 1);
}

touchControls.querySelectorAll("[data-joy]").forEach(button => {
  const bit = Number(button.dataset.joy);
  button.addEventListener("pointerdown", event => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    setJoystickSource(`touch:${event.pointerId}`, bit, true);
  });
  const release = event => setJoystickSource(`touch:${event.pointerId}`, bit, false);
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
});

window.addEventListener("gamepadconnected", event => {
  status.textContent = `Gamepad connected: ${event.gamepad.id}.`;
});
window.addEventListener("gamepaddisconnected", event => {
  for (const source of joystickSources.keys()) {
    if (source.startsWith(`gamepad:${event.gamepad.index}:`)) setJoystickSource(source, joystickSources.get(source), false);
  }
  status.textContent = "Gamepad disconnected.";
});

function pollGamepads() {
  const gamepads = navigator.getGamepads?.() || [];
  for (const gamepad of gamepads) {
    if (!gamepad) continue;
    const prefix = `gamepad:${gamepad.index}:`;
    const directions = [
      ["up-axis", 0, (gamepad.axes[1] ?? 0) < -0.45], ["down-axis", 1, (gamepad.axes[1] ?? 0) > 0.45],
      ["left-axis", 2, (gamepad.axes[0] ?? 0) < -0.45], ["right-axis", 3, (gamepad.axes[0] ?? 0) > 0.45],
      ["up-pad", 0, Boolean(gamepad.buttons[12]?.pressed)], ["down-pad", 1, Boolean(gamepad.buttons[13]?.pressed)],
      ["left-pad", 2, Boolean(gamepad.buttons[14]?.pressed)], ["right-pad", 3, Boolean(gamepad.buttons[15]?.pressed)],
      ["fire-1", 4, Boolean(gamepad.buttons[0]?.pressed)], ["fire-2", 5, Boolean(gamepad.buttons[1]?.pressed)],
    ];
    for (const [name, bit, down] of directions) setJoystickSource(prefix + name, bit, down);
  }
}

function setKey(event, down) {
  if (event.code === "F1" || event.code === "F10" || event.code === "F7" || menuOpen) return;
  if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, button")) return;
  const key = keyCodes[event.code];
  const joy = joystickBits[event.code];
  if (key === undefined && joy === undefined) return;
  event.preventDefault();
  if (down && event.repeat) return;
  if (key !== undefined) core.key(key, down ? 1 : 0);
  if (joy !== undefined) setJoystickSource(`keyboard:${event.code}`, joy, down);
  if (down) pressed.set(event.code, { key, joy });
  else pressed.delete(event.code);
}

window.addEventListener("keydown", event => setKey(event, true));
window.addEventListener("keyup", event => setKey(event, false));
window.addEventListener("blur", () => {
  for (const [code, item] of pressed) {
    if (item.key !== undefined) core.key(item.key, 0);
    if (item.joy !== undefined) setJoystickSource(`keyboard:${code}`, item.joy, false);
    pressed.delete(code);
  }
});

function initializeAudioGraph() {
  if (audioConnected) return;
  if (!window.AudioContext) throw new Error("Web Audio is not available in this browser.");
  audioContext ??= new AudioContext({ sampleRate: 44100 });
  audioPtr ??= core._malloc(1024 * 2 * Float32Array.BYTES_PER_ELEMENT);
  audioNode ??= audioContext.createScriptProcessor(1024, 0, 2);
  audioNode.onaudioprocess = event => {
    const frames = event.outputBuffer.length;
    const offset = audioPtr >> 2;
    core.HEAPF32.fill(0, offset, offset + frames * 2);
    core.readAudio(audioPtr, frames);
    const interleaved = core.HEAPF32.subarray(offset, offset + frames * 2);
    const left = event.outputBuffer.getChannelData(0);
    const right = event.outputBuffer.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      left[i] = interleaved[i * 2];
      right[i] = interleaved[i * 2 + 1];
    }
  };
  audioGain ??= audioContext.createGain();
  audioGain.gain.value = volume;
  audioNode.connect(audioGain);
  audioGain.connect(audioContext.destination);
  audioConnected = true;
  soundButton.textContent = soundEnabled ? "Sound On" : "Sound Off";
}

async function resumeAudio() {
  if (!soundEnabled) return;
  try {
    initializeAudioGraph();
    if (audioContext.state === "suspended") await audioContext.resume();
  } catch (error) {
    soundEnabled = false;
    soundButton.textContent = "Sound Off";
    status.textContent = `Audio error: ${error.message}`;
  }
}

async function setSoundEnabled(enabled) {
  soundEnabled = enabled;
  soundButton.textContent = enabled ? "Sound On" : "Sound Off";
  if (enabled) await resumeAudio();
  else if (audioContext?.state === "running") await audioContext.suspend();
  status.textContent = soundEnabled ? "Sound is on." : "Sound is off.";
  if (menuOpen) drawFrame();
}

function setVolume(level) {
  volume = level;
  if (audioGain) audioGain.gain.setTargetAtTime(level, audioContext.currentTime, 0.02);   // no click
  writePreference("volume", level);
  status.textContent = `Volume ${level * 100}%.`;
  if (menuOpen) drawFrame();
}

soundButton.addEventListener("click", () => setSoundEnabled(!soundEnabled));
window.addEventListener("pointerdown", () => resumeAudio(), { capture: true });

function drawFrame() {
  if (!core) return;
  if (debugScreenView !== "normal") {
    const rendered = core.debugScreen(debugScreenView);
    for (let y = 0; y < rendered.height; y++) for (let x = 0; x < rendered.width; x++) {
      const source = (y * rendered.width + x) * 4;
      const pixel = rendered.bytes[source] | (rendered.bytes[source + 1] << 8) | (rendered.bytes[source + 2] << 16) | 0xFF000000;
      imageWords[(y * 2) * canvas.width + x] = pixel;
      imageWords[(y * 2 + 1) * canvas.width + x] = pixel;
    }
    ctx.putImageData(image, 0, 0);
    if (menuOpen) drawAppMenu();
    return;
  }
  const ptr = core.renderFrame();
  if (!ptr) return;
  const pixels = core.HEAPU32.subarray(ptr >> 2, (ptr >> 2) + canvas.width * canvas.height);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i];
    imageWords[i] = isLittleEndian
      ? (0xFF000000 | ((pixel & 255) << 16) | (pixel & 0xFF00) | ((pixel >>> 16) & 255))
      : (pixel | 0xFF000000);
  }
  ctx.putImageData(image, 0, 0);
  if (menuOpen) drawAppMenu();
}

function drawAppMenu() {
  const groups = menuGroups();
  menuBarLayouts = [];
  menuLayouts = [];
  ctx.save();
  ctx.font = "bold 15px monospace";
  ctx.textBaseline = "middle";
  const barY = 8, barH = 28;
  let barX = 8;
  ctx.fillStyle = "#e7e7e7";
  ctx.fillRect(barX, barY, 500, barH);
  for (let i = 0; i < groups.length; i++) {
    const width = Math.ceil(ctx.measureText(groups[i].label).width) + 22;
    const selected = i === activeMenu;
    menuBarLayouts.push({ index: i, x: barX, width });
    ctx.fillStyle = selected ? "#111" : "#e7e7e7";
    ctx.fillRect(barX, barY, width, barH);
    ctx.fillStyle = selected ? "#fff" : "#111";
    ctx.fillText(groups[i].label, barX + 11, barY + barH / 2);
    barX += width;
  }

  const frame = menuStack.at(-1);
  if (frame) {
    const x = 8, y = 39, width = 430, rowTop = 68, rowHeight = 27;
    const height = 35 + frame.items.length * rowHeight + 24;
    ctx.fillStyle = "#111";
    ctx.fillRect(x - 2, y - 2, width + 4, height + 4);
    ctx.fillStyle = "#d2d2d2";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = "#c5c5c5";
    ctx.fillRect(x + 2, y + 2, width - 4, 25);
    ctx.fillStyle = "#111";
    ctx.font = "bold 14px monospace";
    ctx.fillText(menuStack.map(part => part.title).join("  ›  "), x + 10, y + 14);
    ctx.font = "14px monospace";
    for (let i = 0; i < frame.items.length; i++) {
      const item = frame.items[i];
      const rowY = rowTop + i * rowHeight;
      const selected = i === frame.selected;
      ctx.fillStyle = selected ? "#111" : "#fff";
      ctx.fillRect(x + 3, rowY, width - 6, rowHeight);
      ctx.fillStyle = item.disabled ? "#888" : selected ? "#fff" : "#111";
      const suffix = item.items ? "  ›" : "";
      ctx.fillText(`${item.label}${suffix}`, x + 12, rowY + rowHeight / 2, width - 42);
    }
    const footerY = rowTop + frame.items.length * rowHeight;
    ctx.fillStyle = "#d2d2d2";
    ctx.fillRect(x + 3, footerY, width - 6, 22);
    ctx.fillStyle = "#222";
    ctx.font = "12px monospace";
    const footer = typeEntry ? "Type command, then Enter to send · Esc cancels" : `${status.textContent} · F10 closes`;
    ctx.fillText(footer, x + 10, footerY + 11, width - 20);
    menuLayouts.push({ x, width, rowTop, rowHeight, itemCount: frame.items.length });
  }
  ctx.restore();
}
function animate(time) {
  pollGamepads();
  if (!lastTime) lastTime = time;
  const elapsed = Math.min(time - lastTime, 100);
  lastTime = time;
  if (running) {
    frameDebt = Math.min(frameDebt + elapsed * emulationSpeed, 100);
    const frames = Math.min(Math.floor(frameDebt / 20), 5);
    for (let i = 0; i < frames; i++) {
      const stoppedByDebugger = core.runFrame();
      frameDebt -= 20;
      if (stoppedByDebugger) {
        running = false;
        runButton.textContent = "Resume";
        core.debugPause();
        debuggerMessage = `Breakpoint at ${debugHex(core.debugRegister(7))}.`;
        status.textContent = debuggerMessage;
        break;
      }
    }
    if (frames > 0) {
      drawFrame();
      if (clearHintAfterFrame) {
        hint.hidden = true;
        clearHintAfterFrame = false;
      }
    }
  }
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
