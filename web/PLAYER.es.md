# BluePixel Player 0.1.0

BluePixel Player permite integrar un juego de Amstrad CPC con una única etiqueta HTML. Se distribuye desde el repositorio público de BluePixel mediante jsDelivr; no hay que instalar paquetes ni copiar los archivos del emulador al servidor propio.

## Integración rápida

Coloca el DSK en el mismo sitio web que la página y añade:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0.1.0/web/bluepixel-player.js">
</script>

<bluepixel-player
  disk="./juegos/mi-juego.dsk"
  title="Mi juego de CPC"
  description="Una breve descripción del juego"
  poster="./imagenes/mi-juego.webp">
</bluepixel-player>
```

La portada descarga y examina el DSK. El emulador y el sonido solo arrancan cuando el visitante pulsa **Play**. Si el disco tiene un único punto de entrada probable, BluePixel lo ejecuta automáticamente. Si encuentra varios, muestra un selector de programa. Los catálogos que no pueda interpretar arrancan en el prompt de BASIC.

La versión 0.1.0 admite un único `<bluepixel-player>` por página.

## Atributos

| Atributo | Obligatorio | Descripción |
|---|---:|---|
| `disk` | Sí | URL relativa o absoluta de un DSK en el mismo origen que la página anfitriona. |
| `title` | No | Título de portada. Por defecto: “Amstrad CPC game”. |
| `description` | No | Descripción de portada. |
| `poster` | No | URL de la imagen de portada. Si se omite, aparece la portada estándar de BluePixel. |
| `command` | No | Comando CPC explícito, por ejemplo `run&quot;juego`. Sustituye la detección automática. |
| `machine` | No | `464`, `664` o `6128` (por defecto). |
| `warp` | No | Frames iniciales ejecutados sin dibujar, de 0 a 3000. |
| `interface` | No | Usa `full` para mostrar la interfaz completa. Por defecto aparece el reproductor mínimo. |

El reproductor mínimo incluye pausa/reanudación, sonido, reinicio y pantalla completa. Los dispositivos táctiles reciben automáticamente joystick y botones de disparo en pantalla. La interfaz completa también ofrece archivos, configuración y depurador.

## Diseño adaptable

El componente ocupa el ancho disponible hasta 800 píxeles y conserva la proporción 4:3. Puedes cambiar el ancho máximo desde la página anfitriona:

```css
bluepixel-player {
  max-width: 960px;
  margin-inline: auto;
}
```

## Interfaz completa

```html
<bluepixel-player
  disk="./juegos/mi-juego.dsk"
  title="Mi juego de CPC"
  interface="full">
</bluepixel-player>
```

## Alojamiento y seguridad

- Sirve la página y el DSK mediante HTTP o HTTPS. No funciona desde `file://`.
- El DSK debe usar el mismo protocolo, dominio y puerto que la página que contiene el componente. Así no es necesario configurar CORS.
- BluePixel se ejecuta localmente en el navegador del visitante. La versión 0.1.0 no envía telemetría ni crea cookies analíticas.
- El firmware se descarga desde la versión de BluePixel publicada en jsDelivr.
- El soporte oficial de la versión 0.1.0 cubre navegadores Chromium actuales. Firefox y Safari son experimentales.

## Selección de versión

Usa la versión inmutable en producción:

```text
https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0.1.0/web/bluepixel-player.js
```

Usa el canal compatible 0.x para recibir automáticamente futuras actualizaciones 0.x:

```text
https://cdn.jsdelivr.net/gh/johnlobo/BluePixel@player-v0/web/bluepixel-player.js
```

Fijar una versión exacta es más seguro, porque una actualización del canal puede cambiar el comportamiento. La integración antigua mediante `embed=1` seguirá disponible durante la transición 0.1 y se retirará cuando el reproductor sea estable.

## Licencia

El código fuente de BluePixel se distribuye bajo Apache License 2.0. El firmware de CPC incluido conserva sus respectivos derechos y avisos.
