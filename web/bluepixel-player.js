import { detectRunCandidates } from "./amsdos.js";

const MAX_DISK_BYTES = 8 * 1024 * 1024;
let activePlayer = null;

const template = document.createElement("template");
template.innerHTML = `
  <style>
    :host {
      --bp-background: #071226;
      --bp-panel: #0e1c33;
      --bp-border: #29415f;
      --bp-text: #f5f8ff;
      --bp-muted: #a9bad0;
      --bp-accent: #45d6ff;
      display: block;
      width: 100%;
      max-width: 800px;
      color: var(--bp-text);
      font: 16px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    .player {
      overflow: hidden;
      border: 1px solid var(--bp-border);
      border-radius: 12px;
      background: var(--bp-background);
      box-shadow: 0 18px 50px rgb(0 0 0 / 28%);
    }
    .stage { position: relative; aspect-ratio: 4 / 3; background: #000; }
    :host([interface="full"]) .stage { height: min(80vh, 900px); aspect-ratio: auto; }
    .cover, iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
    .cover {
      display: grid;
      place-items: center;
      isolation: isolate;
      overflow: hidden;
      padding: clamp(24px, 6vw, 56px);
      text-align: center;
      background: radial-gradient(circle at 50% 20%, #173c64 0, var(--bp-background) 62%);
    }
    .cover[hidden], iframe[hidden], .toolbar[hidden] { display: none; }
    .poster { position: absolute; inset: 0; z-index: -2; width: 100%; height: 100%; object-fit: cover; }
    .poster[hidden] { display: none; }
    .shade { position: absolute; inset: 0; z-index: -1; background: linear-gradient(180deg, rgb(2 8 18 / 25%), rgb(2 8 18 / 88%)); }
    .brand { margin: 0 0 12px; color: var(--bp-accent); font: 700 14px/1.2 ui-monospace, monospace; letter-spacing: .16em; text-transform: uppercase; }
    h2 { margin: 0; font-size: clamp(28px, 6vw, 52px); line-height: 1.05; text-wrap: balance; }
    .description { max-width: 560px; margin: 14px auto 0; color: var(--bp-muted); text-wrap: balance; }
    .launcher { display: grid; justify-items: center; gap: 14px; margin-top: 26px; }
    label { display: grid; gap: 6px; width: min(100%, 360px); color: var(--bp-muted); font-size: 14px; text-align: left; }
    select {
      width: 100%; min-height: 44px; padding: 8px 38px 8px 12px;
      border: 1px solid var(--bp-border); border-radius: 7px;
      appearance: none;
      color: var(--bp-text);
      background-color: var(--bp-panel);
      background-image: linear-gradient(45deg, transparent 50%, var(--bp-muted) 50%), linear-gradient(135deg, var(--bp-muted) 50%, transparent 50%);
      background-position: calc(100% - 17px) 18px, calc(100% - 11px) 18px;
      background-repeat: no-repeat;
      background-size: 6px 6px;
      font: inherit;
    }
    button {
      min-height: 44px; padding: 10px 18px;
      border: 1px solid var(--bp-border); border-radius: 7px;
      color: var(--bp-text); background: var(--bp-panel);
      font: 700 15px/1 system-ui, sans-serif; cursor: pointer;
    }
    button:hover:not(:disabled) { border-color: var(--bp-accent); }
    button:focus-visible, select:focus-visible { outline: 3px solid color-mix(in srgb, var(--bp-accent) 60%, transparent); outline-offset: 2px; }
    button:disabled { cursor: wait; opacity: .6; }
    .play { min-width: 150px; color: #03101e; border-color: var(--bp-accent); background: var(--bp-accent); }
    .status { min-height: 24px; margin: 12px 0 0; color: var(--bp-muted); font-size: 14px; }
    .status.error { color: #ff9a9a; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px; border-top: 1px solid var(--bp-border); background: var(--bp-panel); }
    .toolbar button { flex: 1 1 110px; }
    @media (max-width: 520px) {
      .cover { padding: 20px; }
      .description { font-size: 14px; }
      .launcher { margin-top: 18px; }
    }
  </style>
  <section class="player" aria-label="BluePixel Amstrad CPC player">
    <div class="stage">
      <div class="cover">
        <img class="poster" alt="" hidden>
        <div class="shade"></div>
        <div>
          <p class="brand">BluePixel · Amstrad CPC</p>
          <h2 class="game-title"></h2>
          <p class="description"></p>
          <div class="launcher">
            <label class="program" hidden>Program to run<select class="program-select"></select></label>
            <button class="play" type="button" disabled>Loading…</button>
          </div>
          <p class="status" role="status" aria-live="polite"></p>
        </div>
      </div>
      <iframe class="emulator-frame" title="BluePixel Amstrad CPC emulator" allow="autoplay; fullscreen" hidden></iframe>
    </div>
    <div class="toolbar" hidden>
      <button class="pause" type="button">Pause</button>
      <button class="sound" type="button">Sound on</button>
      <button class="reset" type="button">Reset</button>
      <button class="fullscreen" type="button">Full screen</button>
    </div>
  </section>`;

function safeMachine(value) {
  return ["464", "664", "6128"].includes(value) ? value : "6128";
}

function safeWarp(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) && number >= 0 ? Math.min(number, 3000) : 0;
}

class BluePixelPlayer extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).append(template.content.cloneNode(true));
    this.elements = Object.fromEntries([...this.shadowRoot.querySelectorAll("[class]")]
      .flatMap(element => [...element.classList].map(name => [name, element])));
    this.token = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    this.diskBytes = null;
    this.diskUrl = null;
    this.shellHtml = null;
    this.candidates = [];
    this.started = false;
    this.ready = false;
    this.onMessage = this.onMessage.bind(this);
  }

  connectedCallback() {
    if (activePlayer && activePlayer !== this) {
      this.showError("Only one BluePixel player can be used on a page.");
      return;
    }
    activePlayer = this;
    this.renderCover();
    this.elements.play.addEventListener("click", () => this.start());
    this.elements.pause.addEventListener("click", () => this.sendCommand("pause"));
    this.elements.sound.addEventListener("click", () => this.sendCommand("sound"));
    this.elements.reset.addEventListener("click", () => this.sendCommand("reset"));
    this.elements.fullscreen.addEventListener("click", () => this.toggleFullscreen());
    window.addEventListener("message", this.onMessage);
    this.loadDisk();
  }

  disconnectedCallback() {
    window.removeEventListener("message", this.onMessage);
    if (activePlayer === this) activePlayer = null;
  }

  renderCover() {
    this.elements["game-title"].textContent = this.getAttribute("title") || "Amstrad CPC game";
    this.elements.description.textContent = this.getAttribute("description") || "Play directly in your browser with BluePixel.";
    const poster = this.getAttribute("poster");
    if (poster) {
      this.elements.poster.src = new URL(poster, document.baseURI).href;
      this.elements.poster.hidden = false;
    }
  }

  async loadDisk() {
    const value = this.getAttribute("disk");
    if (!value) return this.showError("The disk attribute is required.");
    try {
      const url = new URL(value, document.baseURI);
      if (!/^https?:$/.test(url.protocol) || url.origin !== location.origin) {
        throw new Error("The DSK must use HTTP or HTTPS and be hosted on this website.");
      }
      const shellRequest = fetch(new URL("./index.html", import.meta.url));
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) throw new Error(`Could not load the DSK (HTTP ${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_DISK_BYTES) throw new Error("The DSK is empty or larger than 8 MB.");
      const shellResponse = await shellRequest;
      if (!shellResponse.ok) throw new Error(`Could not load BluePixel (HTTP ${shellResponse.status}).`);
      const shellHtml = await shellResponse.text();
      if (!shellHtml.includes("<script type=\"module\" src=\"app.js\"></script>")) throw new Error("The BluePixel player template is not valid.");
      this.diskUrl = url;
      this.diskBytes = bytes;
      this.shellHtml = shellHtml;
      this.candidates = detectRunCandidates(bytes);
      this.renderCandidates();
      this.elements.play.disabled = false;
      this.elements.play.textContent = "Play";
      this.elements.status.classList.remove("error");
      this.elements.status.textContent = this.candidates.length ? "Ready to play." : "Ready. The CPC will start in BASIC.";
    } catch (error) { this.showError(error.message); }
  }

  renderCandidates() {
    const explicit = this.getAttribute("command");
    if (explicit || this.candidates.length < 2) return;
    this.elements["program-select"].replaceChildren(...this.candidates.map(candidate => {
      const option = document.createElement("option");
      option.value = candidate.command;
      option.textContent = candidate.name;
      return option;
    }));
    this.elements.program.hidden = false;
  }

  selectedCommand() {
    if (this.hasAttribute("command")) return this.getAttribute("command").replace(/[\r\n]+$/, "");
    if (this.candidates.length > 1) return this.elements["program-select"].value;
    return this.candidates[0]?.command || "";
  }

  start() {
    if (this.started || !this.diskBytes) return;
    this.started = true;
    this.elements.play.disabled = true;
    this.elements.play.textContent = "Starting…";
    this.elements.status.classList.remove("error");
    this.elements.status.textContent = "Starting the emulator…";
    const base = new URL("./", import.meta.url).href;
    const metadata = `<base href="${base}"><meta name="bluepixel-player" content="${this.token}"><meta name="bluepixel-machine" content="${safeMachine(this.getAttribute("machine"))}">`;
    let shell = this.shellHtml.replace("<head>", `<head>${metadata}`);
    if (this.getAttribute("interface") !== "full") shell = shell.replace("<html lang=\"en\">", "<html lang=\"en\" class=\"embed\">");
    this.elements["emulator-frame"].srcdoc = shell;
    this.elements["emulator-frame"].hidden = false;
  }

  onMessage(event) {
    if (event.source !== this.elements["emulator-frame"].contentWindow || event.data?.token !== this.token) return;
    const message = event.data;
    if (message.type === "bluepixel:ready" && !this.ready) {
      this.ready = true;
      const bytes = this.diskBytes.slice().buffer;
      this.elements["emulator-frame"].contentWindow.postMessage({
        type: "bluepixel:init", token: this.token, disk: bytes,
        name: this.diskUrl.pathname.split("/").pop() || "game.dsk",
        source: this.diskUrl.href, command: this.selectedCommand(), warp: safeWarp(this.getAttribute("warp")),
      }, location.origin, [bytes]);
    } else if (message.type === "bluepixel:started") {
      this.elements.cover.hidden = true;
      this.elements.toolbar.hidden = this.getAttribute("interface") === "full";
      this.elements.status.textContent = "";
      this.elements["emulator-frame"].focus();
    } else if (message.type === "bluepixel:state") {
      this.elements.pause.textContent = message.running ? "Pause" : "Resume";
      this.elements.sound.textContent = message.sound ? "Sound off" : "Sound on";
    } else if (message.type === "bluepixel:error") {
      this.elements["emulator-frame"].hidden = true;
      this.elements.cover.hidden = false;
      this.started = false;
      this.ready = false;
      this.showError(message.message || "The emulator could not start.", true);
    }
  }

  sendCommand(command) {
    if (!this.ready) return;
    this.elements["emulator-frame"].contentWindow.postMessage({ type: "bluepixel:command", token: this.token, command }, location.origin);
  }

  async toggleFullscreen() {
    try {
      if (document.fullscreenElement === this) await document.exitFullscreen();
      else await this.requestFullscreen();
    } catch {
      this.elements.fullscreen.textContent = "Full screen unavailable";
      this.elements.fullscreen.disabled = true;
    }
  }

  showError(message, retry = false) {
    this.elements.status.textContent = message;
    this.elements.status.classList.add("error");
    this.elements.play.textContent = retry ? "Try again" : "Unavailable";
    this.elements.play.disabled = !retry;
  }
}

if (!customElements.get("bluepixel-player")) customElements.define("bluepixel-player", BluePixelPlayer);
