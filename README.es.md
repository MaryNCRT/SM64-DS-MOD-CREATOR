# SM64DS Mod Creator

[English](README.md) · **Español**

Visor de modelos y editor de modelos de personajes para el **port de PC de Super Mario 64 DS**. Es el visor y el editor «REPLACE MODEL» del launcher del port de UMK3, llevados a los modelos, rigs y motor de SM64DS, en una ventana con el estilo del launcher del port (y que se puede maximizar).

Los mods que crea se guardan directamente en la carpeta `mods/` del juego, en el formato que el port ya entiende, para activarlos desde la pestaña **Mods** del propio launcher.

> **No incluye datos del juego.** Todos los modelos, texturas y animaciones se leen al vuelo de **tu propio volcado del cartucho**, tal como lo extrajo el launcher. El aspecto (madera, pergamino, fuentes) también se lee al vuelo de **tu** `SM64DSLauncher.exe`.

## Qué hace

- **Visor** de Mario, Luigi, Wario y Yoshi (cuerpo y cabezas, con y sin gorra) con su esqueleto de 16 huesos y las ~200 animaciones del juego por personaje: reproducir, pausa, bucle, interpolación suave, velocidad y fotograma.
- **Otros modelos**: cualquier `.bmd` del juego (enemigos, objetos, escenarios) con las animaciones de su carpeta.
- Modos de vista del visor de MK3: texturas, sólido, pesos, alambre, rig y suelo, con la cámara al estilo Blender (teclado numérico, gizmo de ejes).
- **Editor de modelos** (el de MK3, adaptado):
  - **REEMPLAZAR MODELO**: trae un FBX, GLB u OBJ (Blender, Mixamo…) y lo ajusta a los huesos del juego.
  - **EDITAR MODELO**: abre el modelo que estás viendo.
  - Mover y girar huesos con gizmo, pintar pesos, deshacer/rehacer, texturas por material, shape keys y vista previa con las animaciones del juego.
- **Texturas**: cambiar cualquier textura por un PNG (se convierte a un formato del DS), guardarla como PNG o quitarla.
- **Exportar** a GLB, FBX u OBJ con el esqueleto y las animaciones. El primer clip es una T-pose de un fotograma, para que Blender abra el modelo en T.
- **Mis mods**: nombre, id, autor, versión y descripción. Lista de archivos que reemplaza el mod, guardado en `mods/<id>/` y reabrir un mod para seguir editándolo.
- **Memoria del juego**: amplía la memoria donde el juego guarda los modelos, para que quepan modelos grandes. Ver más abajo.

## Requisitos

- Windows 10 u 11.
- El port de SM64DS, con el launcher habiendo extraído tu ROM al menos una vez (debe existir la carpeta `extracted/`).

## Instalación y uso

1. Pon `SM64DSModCreator.exe` en la carpeta del port, junto a `SM64DSLauncher.exe`. Si lo pones en otro sitio, te pedirá la carpeta.
2. Ábrelo y ve a **PERSONAJES**. Elige un personaje y una **PARTE**: cuerpo, cabeza con gorra o cabeza sin gorra.
3. Pestaña **EDITAR MODELO**:
   - **REEMPLAZAR MODELO** con tu FBX/GLB/OBJ, o **EDITAR MODELO** sobre el del juego.
   - Ajusta huesos, pesos y texturas, y pulsa **AÑADIR AL MOD**.
4. Ve a **MIS MODS**, ponle nombre y pulsa **GUARDAR MOD**. Se crea `mods/<id>/` y se añade a `mods/order.json`.
5. Abre el launcher (**ABRIR LAUNCHER**), activa el mod en la pestaña **Mods** y juega.

### Cabezas

En SM64DS la cabeza es **un modelo aparte** (`mario_head_cap.bmd` / `mario_head_nocap.bmd`) que el juego coloca sobre el hueso `face_1` del cuerpo.

- Si traes un **cuerpo nuevo** con su propia cabeza, el Mod Creator quita automáticamente las cabezas del juego (con y sin gorra), para que no salgan dos. También hay un botón **QUITAR / DEVOLVER LA CABEZA DEL JUEGO**.
- Si traes una **cabeza nueva**, se guarda para las dos versiones (con y sin gorra).
- Si tu archivo de Blender sigue llevando dentro el modelo original que exportó el Mod Creator (mallas llamadas como el modelo, p. ej. `mario_head_cap`, `mario_head_cap_1`), esas mallas se descartan al importar. Además se usan como referencia para colocar tu modelo exactamente en su sitio y bien orientado.
- La esfera (`Icosphere`) que crea Blender al importar un GLB para dibujar los huesos también se descarta.

## Cómo funciona

Es una app de **Electron** con la interfaz en **Svelte 5 + three.js**.

```
main.js, preload.js      ventana (sin marco, maximizable), IPC
lib/rom.js               lee extracted/dsd/files y los miembros de ARCHIVE/*.narc
                         (los modelos de los personajes viven en arc0.narc)
lib/art.js               saca el arte y las fuentes del launcher de su bundle .NET
                         (SM64DSLauncher.Ava.dll, recursos Avalonia /art/*)
lib/mods.js              escribe mods/<id>/mod.json, files/<ruta>, creator/, order.json
lib/gamepatch.js         memoria del juego (ver abajo)
ui/src/lib/sm64/         la parte de SM64DS:
  bmd.js                 lector BMD/BCA/NARC/LZ77 y texturas del DS (los 7 formatos)
  fighter.js             convierte un BMD + sus BCA al «luchador» que usa el editor de MK3
  bmdwrite.js            escritor BMD
  build.js               del resultado del editor a un BMD; cambiar/quitar texturas
  texenc.js              imágenes a texturas del DS (256 colores o A3I5)
  lz77.js                compresor LZ77 del BIOS del DS
  desc.js                exportación GLB/FBX/OBJ
ui/src/lib/mk3/          módulos del launcher de UMK3 reutilizados (rig, importadores,
                         exportadores, cámara, kit de vista)
ui/src/lib/ui/           Viewer, ModelImport (editor de MK3 adaptado), MyMods
```

### El formato y el motor

La estructura del BMD sale del decomp de SM64DS (`include/BMD_File.h`, `port/ntr/bmd.cpp`):

- **Cabecera**: 0x3c bytes. El campo `0x38` marca dónde empiezan los píxeles de las texturas, que van al final del archivo.
- **Registros**: huesos de 0x40 bytes, display lists de 0x10, materiales de 0x30, texturas de 0x14 y paletas de 0x10.
- **Cada vértice va con un solo hueso.** El DS elige la matriz con `MTX_RESTORE`, a través de la lista de matrices del grupo y del mapa matriz→hueso. El editor muestra la vista «1 hueso por vértice» y el escritor asigna cada vértice a su hueso de más peso.
- **Se conserva el esqueleto del juego** (16 huesos, mismo orden y nombres), así que todas las animaciones del juego siguen funcionando. Por eso no hay modo «mantener proporciones»: los BCA del juego mueven cada hueso.
- **Los materiales y texturas del juego se conservan por nombre.** El juego los busca así: el parpadeo de los ojos (BTP), ocultar la gorra… Una textura del juego reemplazada mantiene su nombre.
- **Texturas**: los dibujos se convierten a 256 colores (formato 4), o a A3I5 si tienen transparencia parcial.
- **Display lists compactas**: vértices `VTX_10`, y UV y normal solo cuando cambian. El archivo se comprime en LZ77 con la cabecera `LZ77`, como los del juego.
- **Animaciones compartidas** (`wait`, `run`…): llevan las proporciones de Mario en cada hueso. El visor toma de ellas el movimiento y deja a Wario y a Yoshi con sus propias proporciones.
- **Luigi** tiene texturas `_1` (normal) y `_2` (semitransparente, la de la gorra de invisibilidad). El visor muestra la `_1`; el archivo guardado no cambia.

### Memoria del juego

El juego guarda en su *game heap* el BMD descomprimido de cada personaje. Tiene unos 370 KB libres para todo, y un modelo importado de miles de triángulos no cabe: el juego llega a `Crash()` al cargar el nivel.

`walk_window.exe` crea ese heap con `0x3b000 + SM64DS_HUB_HEAP_EXTRA` justo antes de `mHeap::Heap_t::InitializeGameHeap`, y lo saca de un root heap de 32 MB. En **MIS MODS → MEMORIA DEL JUEGO**, el Mod Creator cambia ese tamaño base en el exe:

- Opciones: original, +2, +8 o +16 MB.
- Cambia **un único valor** (`add eax, imm32`).
- Guarda una copia del original como `walk_window.exe.heap-orig`.

Si el juego se actualiza, vuelve a pulsarlo. Para jugar en línea, todos los jugadores deberían usar la misma memoria.

## Compilar desde el código

```bash
npm install
```

```bash
npm start
```

```bash
npm run dist
```

`npm start` compila la interfaz y abre la app. `npm run dist` genera `dist/SM64DSModCreator.exe` (portable).

## Estado

En desarrollo. Pendiente de probar a fondo dentro del juego con modelos importados.

## Apoya el port de SM64DS

El port con el que funciona esta herramienta es obra de **[tangos](https://github.com/tangosdev)** ([sm64ds-pc-port](https://github.com/tangosdev/sm64ds-pc-port)). Si te gusta, apoya su trabajo en Patreon: **[patreon.com/the_tango](https://www.patreon.com/cw/the_tango)**. Descarga el port en [tangos.dev/downloads](https://tangos.dev/downloads).

## Licencia

GPL-2.0-or-later (ver `LICENSE`). Incluye código del launcher del port de UMK3 y, a través de él, de Blender.

Super Mario 64 DS es de Nintendo. Este proyecto no está afiliado a Nintendo ni incluye ninguno de sus datos.
