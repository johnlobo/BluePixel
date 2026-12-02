# BluePixel Web

The browser build reuses the portable C emulator core through WebAssembly. It currently supports a CPC 6128, DSK images in drives A and B, CDT/TZX/VOC/WAV tape playback, SNA snapshot loading and saving, keyboard and gamepad input, audio, and downloading disk images from both drives. The bundled CPC 6128 OS, BASIC and AMSDOS ROMs load automatically at startup.

Firmware is included in `web/roms/`. User-loaded media stays in the browser on the user’s device.

To embed a DSK in another website with the jsDelivr Web Component, see the BluePixel Player 0.1.0 guide in [English](PLAYER.en.md) or [Spanish](PLAYER.es.md).

## Ejecutar una copia local

Los archivos precompilados `bluepixel-capi.js` y `bluepixel-capi.wasm` están incluidos. No necesitas instalar Emscripten para usar la versión web. Desde la carpeta raíz del repositorio, inicia un servidor HTTP:

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
```

Abre <http://localhost:8080/>. El servidor HTTP es necesario porque los navegadores no cargan módulos WebAssembly desde URLs `file://`.

### Recompilar el núcleo (opcional)

Sólo hace falta Emscripten si modificas el núcleo C. Instálalo con Homebrew en macOS o sigue las [instrucciones oficiales del SDK de Emscripten](https://emscripten.org/docs/getting_started/downloads.html) en otros sistemas; después ejecuta:

```sh
tools/build-web.sh
```

## Controls

- CPC 6128 firmware loads automatically. Change the OS, BASIC or disk ROM from **Settings → Memory**.
- Insert a DSK image into Drive A or Drive B, or load/save the CPC state as an SNA snapshot from the in-screen File menu. Save disk images separately from each drive menu.
- Load CDT/TZX, VOC or WAV cassette files from **File → Tape**. Play, stop, rewind or remove the tape there; type `RUN""` or `LOAD""` on the CPC to load a program.
- Save a PNG of the CPC display with **File → Save Screenshot…**. Use **Settings → Machine → Full Screen** to enlarge the screen while preserving its 4:3 aspect ratio.
- **Settings → Display** selects colour, green or greyscale monitor output, screen width, and emulation speed from 50% to 500%. These choices are stored in browser local storage.
- Open the web debugger in its own window with **F7** or **Debug → Open Debugger…**; opening it pauses emulation. It shows Z80 registers and disassembly, supports Step Into/Over/Out, code and memory read/write breakpoints, conditional expressions, pass counts and logpoint messages. **History…**, **Watch…** and **Log…** expose the execution history, persistent expression watches and logpoint output. The Screen selector shows the normal, raster/beam or video-memory view. The editable memory view covers the current 64K CPU map. Example conditions and watches: `A=#42`, `PC>=#C000`, `peek(#4000)`.
- The CPC starts after its required ROMs load. Click the screen to see the **F10** menu and **F7** debugger shortcuts; the in-screen menu follows the macOS app structure (**BluePixel**, **File**, **Settings**, **Debug**, **Help**). Navigate with the arrow keys and Enter; use Left/Right for menu navigation. Press **F10** or **Escape** to close it. Click the screen and use the keyboard. Arrow keys also act as joystick directions; Control and Alt act as fire buttons. Standard gamepads use the D-pad or left stick, with A/B as fire buttons. Phones and tablets (touch as the main input) get an on-screen joystick automatically; laptops with a touch screen do not. Change it in **Settings → Controls**; the choice is remembered.
- **Settings → Sound → Volume** sets 25%, 50%, 75% or 100%; the choice is stored in browser local storage.
- **Settings → Controls** enables the AMX mouse and its optional pointer lock. Movement is scaled to the CPC's logical resolution, fast movement is retained across frames, and the host cursor is hidden over the screen while AMX is active. Screen clicks go directly to the AMX without showing the menu overlay; press **F10** to open it. Pointer lock keeps receiving movement at the screen edges; press Escape to release it.
- **Settings → Advanced** exposes the CRTC type, RAM size, Plus/PPI, fast disc, turbo, four drives, AMDrum, Digiblaster, Multiface II, joystick, palette, stereo, device sounds, 32 ROM slots and 50 Hz refresh options. The configuration is stored locally.
- Sound is enabled by default and starts after the first click or key press, as required by browser audio policies. Toggle it from **Settings → Sound**.
- Disk writes are kept in memory independently for drives A and B. Use each drive’s **Download Changed Disc** menu item to save its DSK image.

The web UI is intentionally separate from the macOS AppKit frontend. Session recording/replay, cartridges, and Plus-specific configuration are not part of this browser version.

## Find Graphics

En el depurador (F7), el botón **Graphics…** abre una ventana flotante que muestra la memoria como gráficos del CPC: modo 0, 1 o 2, lineal o con el entrelazado de pantalla (8 líneas), con la paleta actual o en grises.

- **Dirección:** hex (`C000`, `#C000`), un símbolo, un registro (`hl`, `de`…) o una suma con `+`/`-` (`spr_jugador+10`; los números son hexadecimales). Los símbolos vienen de **Load Symbols…** o de `?sym=`.
- **Hoja de fotogramas:** *Frames*, *Columns* y *Stride* dibujan varios fotogramas del mismo tamaño; el stride por defecto es ancho × alto.
- **Recorrer la memoria:** rueda o ↑↓ (una fila), ←→ (un byte), RePág/AvPág (un fotograma; con ⇧, toda la hoja).
- **Ratón:** muestra fotograma, posición, dirección, byte, pluma y símbolo del píxel.
- **Live** refresca 10 veces por segundo; **Export PNG…** guarda al zoom elegido; **Copy** lo copia al portapapeles; **Mark as data** marca el rango como `DB` en el desensamblado.

La lógica está en `graphics-viewer.js` y la prueba en `Tests/wasm/test_graphics_viewer.mjs`.

## Carga por URL

La página acepta parámetros para arrancar un juego sin pasar por los menús:

```
index.html?disk=../gamez/catdoku.dsk&sym=../gamez/catdoku.noi&run=run%22catdoku&warp=1000
```

| Parámetro | Efecto |
|---|---|
| `disk` | Inserta el DSK en la unidad A. |
| `sym` | Carga símbolos `.noi` o `.map` de SDCC (los mismos formatos que la app nativa; se omiten `s__*`, `l__*`, `.__.`). Se ven en el depurador (F7). |
| `run` | Teclea el texto y Return tras 150 frames de arranque. Máximo 200 caracteres, sin caracteres de control. |
| `warp` | Frames que se ejecutan sin dibujar al arrancar (incluye los 150 de arranque), máximo 3000. |
| `machine` | `464`, `664` o `6128` (por defecto). Elige el modelo antes de cargar las ROMs: RAM (64K en 464 y 664) y su OS y BASIC; la ROM de disco se mantiene (como un 464 con DDI-1). |

Con `embed=1` la página muestra solo la pantalla del CPC, ajustada a 4:3 dentro de la ventana, sin cabecera ni pie: es el modo para meterla en un `<iframe>`. Los menús (F10) y el depurador (F7) siguen disponibles.

`disk` y `sym` se resuelven respecto a la página y solo se aceptan del mismo origen; una URL de otro sitio se rechaza y se indica en la barra de estado. Si un recurso falla, el resto se carga igual. Sin parámetros la página arranca como siempre. La lógica está en `autoload.js` y la prueba en `Tests/wasm/test_autoload.mjs`.

## Ficheros guardados en el navegador

Un disco cargado con `?disk=` conserva lo que el programa escribe en él (partidas guardadas, récords, opciones) entre visitas, sin descargar el disco.

- **Qué se guarda.** Cada 2 segundos la página exporta el disco de la unidad A. Cuando ha cambiado y sigue igual en la comprobación siguiente (el programa terminó de escribir), compara sus ficheros con los del disco publicado y guarda en IndexedDB los nuevos o modificados. No se guarda el disco entero.
- **Cuándo vuelve.** En la siguiente visita, la página baja el disco publicado, le escribe esos ficheros y lo inserta. La barra de estado lo indica: `restored CATDOKU.SAV`.
- **Versiones nuevas del juego.** Como solo se guardan los ficheros escritos, una versión nueva del disco publicado carga con los ficheros guardados de la anterior.
- **Clave.** La ruta del disco sin parámetros: `../gamez/catdoku.dsk?v=123` y `../gamez/catdoku.dsk` comparten los mismos ficheros guardados.
- **Empezar de cero.** Menú (F10) > File > Drive A: > Forget Saved Files, y recargar la página.

Límites:

- Solo discos en formato DATA de AMSDOS (9 sectores de 512 bytes, `C1`..`C9`). En otros formatos no se guarda nada y el disco carga como siempre.
- Un fichero del disco publicado que el programa borra vuelve a aparecer en la siguiente visita (se guarda lo nuevo o cambiado, no los borrados). Un fichero creado por el programa y luego borrado sí desaparece.
- Los ficheros quedan en este navegador; otro navegador u otro equipo no los ve. Borrar los datos del sitio los elimina.
- Si un fichero guardado no cabe en el disco publicado, se avisa en la barra de estado y se carga el resto.
- Un disco insertado a mano (F1) no se vigila.

El formato de disco está en `amsdos.js` (listar, leer, escribir y borrar ficheros dentro de un DSK, estándar o extendido) y la lógica de guardado en `persist.js`. Pruebas: `Tests/wasm/test_amsdos.mjs` comprueba los ficheros contra la ROM AMSDOS real (el CPC lee un fichero escrito por `amsdos.js` y `amsdos.js` lee uno grabado con `SAVE`); `Tests/wasm/test_persist.mjs` cubre qué ficheros se guardan, cuándo y cómo vuelven a un disco nuevo.

## Publishing

The repository includes a GitHub Pages workflow at `.github/workflows/deploy-pages.yml`. It deploys the precompiled contents of `web/` on every push to `main`; it can also be run manually from the Actions tab. Emscripten is not needed for deployment.

GitHub Pages serves the static files in `web/`. The bundle includes `web/roms/` and starts the CPC 6128 automatically.
