# BluePixel Player 0.1.0

BluePixel Player embeds an Amstrad CPC game with one HTML element. It is distributed from the public BluePixel GitHub repository through jsDelivr; no package manager or BluePixel files are required on your server.

## Quick start

Place the DSK on the same website as your page, then add:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0.1.0/web/bluepixel-player.js">
</script>

<bluepixel-player
  disk="./games/my-game.dsk"
  title="My CPC game"
  description="A short description of the game"
  poster="./images/my-game.webp">
</bluepixel-player>
```

The cover downloads and inspects the DSK. The emulator and sound start only after the visitor presses **Play**. When the disc has one likely entry point, BluePixel runs it automatically. When it has several, the cover displays a program selector. Unknown disc catalogues start at the BASIC prompt.

Only one `<bluepixel-player>` may be present on a page in version 0.1.0.

## Attributes

| Attribute | Required | Description |
|---|---:|---|
| `disk` | Yes | Relative or absolute URL of a DSK on the same origin as the host page. |
| `title` | No | Cover title. Defaults to “Amstrad CPC game”. |
| `description` | No | Cover description. |
| `poster` | No | Cover image URL. BluePixel uses its standard cover when omitted. |
| `command` | No | Explicit CPC command, for example `run&quot;game`. Overrides automatic detection. |
| `machine` | No | `464`, `664` or `6128` (default). |
| `warp` | No | Initial frames run without drawing, from 0 to 3000. |
| `interface` | No | Use `full` for the complete BluePixel interface. The default is the minimal player. |

The minimal player includes pause/resume, sound, reset and full-screen controls. Touch devices get the on-screen joystick and fire buttons automatically. The complete interface also exposes files, settings and the debugger.

## Responsive layout

The component fills its available width up to 800 pixels and preserves a 4:3 display. Override its maximum width from the host page when needed:

```css
bluepixel-player {
  max-width: 960px;
  margin-inline: auto;
}
```

## Full interface

```html
<bluepixel-player
  disk="./games/my-game.dsk"
  title="My CPC game"
  interface="full">
</bluepixel-player>
```

## Hosting and security

- Serve the page and DSK over HTTP or HTTPS. `file://` is not supported.
- The DSK must use the same protocol, hostname and port as the page containing the component. This avoids requiring CORS configuration.
- BluePixel executes locally in the visitor’s browser. Version 0.1.0 sends no telemetry and creates no analytics cookies.
- Firmware is downloaded from the versioned BluePixel release on jsDelivr.
- Official 0.1.0 support covers current Chromium browsers. Firefox and Safari are experimental.

## Version selection

Use the immutable release in production:

```text
https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0.1.0/web/bluepixel-player.js
```

Use the compatible 0.x channel to receive later 0.x updates automatically:

```text
https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0/web/bluepixel-player.js
```

Pinning an exact release is safer because a channel update may change behaviour. The old `embed=1` URL integration remains available during the 0.1 transition and will be retired after the player is stable.

## Licence

BluePixel source code is licensed under the Apache License 2.0. Bundled CPC firmware remains subject to its respective rights and notices.
