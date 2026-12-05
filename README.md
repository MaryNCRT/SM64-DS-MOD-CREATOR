# SM64DS Mod Creator

**English** · [Español](README.es.md)

A model viewer and character model editor for the **[Super Mario 64 DS PC port](https://tangos.dev/downloads)** by **[tangos](https://github.com/tangosdev)** ([sm64ds-pc-port](https://github.com/tangosdev/sm64ds-pc-port), built on the [sm64ds-decomp](https://github.com/tangosdev/sm64ds-decomp)). The port is tangos' work; this tool is a separate mod creator for it. It brings the model viewer and the "REPLACE MODEL" editor from the UMK3 port's launcher to SM64DS's models, rigs and engine. It runs in a window styled like the port's launcher, and the window can be maximised.

The mods it creates are saved straight into the game's `mods/` folder, in the format the port already reads, so you switch them on from the launcher's own **Mods** page.

> **No game data is included.** Every model, texture and animation is read at run time from **your own cartridge dump**, as the launcher unpacked it. The look (wood, parchment, fonts) is also read at run time from **your** `SM64DSLauncher.exe`.

## What it does

- **Viewer** for Mario, Luigi, Wario and Yoshi (body and heads, with and without the cap). Each character is shown on its 16-bone skeleton with the game's ~200 animations: play, pause, loop, smooth blending, speed and frame.
- **Other models**: any `.bmd` in the game (enemies, objects, stages), with the animations in its folder.
- The MK3 viewer's display modes: textures, solid, weights, wireframe, rig and floor, with a Blender-style camera (numpad, axis gizmo).
- **Model editor** (MK3's, adapted):
  - **REPLACE MODEL**: bring in an FBX, GLB or OBJ (Blender, Mixamo…) and fit it to the game's bones.
  - **EDIT MODEL**: opens the model you are looking at.
  - Move and rotate bones with a gizmo, weight painting, undo/redo, per-material textures, shape keys, and a preview with the game's animations.
- **Textures**: change any texture for a PNG (it is converted to a DS format), save it as a PNG, or remove it.
- **Export** to GLB, FBX or OBJ with the skeleton and animations. The first clip is a one-frame T-pose, so Blender opens the model in T.
- **My mods**: name, id, author, version and description. A list of the files the mod replaces, saving to `mods/<id>/`, and reopening a mod to keep editing it.
- **Game memory**: makes the memory the game keeps models in larger, so big models fit. See below.

## Requirements

- Windows 10 or 11.
- The SM64DS PC port, with the launcher having unpacked your ROM at least once (the `extracted/` folder must exist).

## Install and use

1. Put `SM64DSModCreator.exe` in the port's folder, next to `SM64DSLauncher.exe`. If you put it somewhere else, it asks for the folder.
2. Open it and go to **CHARACTERS**. Pick a character and a **PART**: body, head with cap, or head without cap.
3. On the **EDIT MODEL** tab:
   - Use **REPLACE MODEL** with your FBX/GLB/OBJ, or **EDIT MODEL** on the game's own.
   - Adjust the bones, weights and textures, then press **ADD TO THE MOD**.
4. Go to **MY MODS**, give it a name and press **SAVE MOD**. This creates `mods/<id>/` and adds it to `mods/order.json`.
5. Open the launcher (**OPEN LAUNCHER**), switch the mod on in the **Mods** page, and play.

### Heads

In SM64DS the head is **a separate model** (`mario_head_cap.bmd` / `mario_head_nocap.bmd`) that the game places on the body's `face_1` bone.

- If you bring in a **new body** that has its own head, the Mod Creator removes the game's heads (with and without the cap) automatically, so you don't get two. There is also a **REMOVE / BRING BACK THE GAME'S HEAD** button.
- If you bring in a **new head**, it is saved for both versions (with and without the cap).
- If your Blender file still contains the original model the Mod Creator exported (meshes named after the model, e.g. `mario_head_cap`, `mario_head_cap_1`), those meshes are dropped on import. They are also used as a reference to place your model exactly where it belongs, the right way up.
- The sphere (`Icosphere`) that Blender creates when importing a GLB, to draw the bones, is dropped too.

## How it works

It is an **Electron** app with its interface in **Svelte 5 + three.js**.

```
main.js, preload.js      the window (frameless, maximisable), IPC
lib/rom.js               reads extracted/dsd/files and the members of ARCHIVE/*.narc
                         (the characters' models live in arc0.narc)
lib/art.js               takes the launcher's art and fonts out of its .NET bundle
                         (SM64DSLauncher.Ava.dll, Avalonia resources /art/*)
lib/mods.js              writes mods/<id>/mod.json, files/<path>, creator/, order.json
lib/gamepatch.js         game memory (see below)
ui/src/lib/sm64/         the SM64DS part:
  bmd.js                 BMD/BCA/NARC/LZ77 reader and DS textures (all 7 formats)
  fighter.js             turns a BMD + its BCAs into the "fighter" the MK3 editor uses
  bmdwrite.js            BMD writer
  build.js               from the editor's result to a BMD; changing/removing textures
  texenc.js              pictures to DS textures (256 colours or A3I5)
  lz77.js                the DS BIOS LZ77 compressor
  desc.js                GLB/FBX/OBJ export
ui/src/lib/mk3/          modules reused from the UMK3 launcher (rig, importers,
                         exporters, camera, view kit)
ui/src/lib/ui/           Viewer, ModelImport (MK3's editor, adapted), MyMods
```

### The format and the engine

The BMD layout comes from the SM64DS decomp (`include/BMD_File.h`, `port/ntr/bmd.cpp`):

- **Header**: 0x3c bytes. The field at `0x38` marks where the texture pixels start, and they go at the end of the file.
- **Records**: 0x40-byte bones, 0x10-byte display lists, 0x30-byte materials, 0x14-byte textures and 0x10-byte palettes.
- **Every vertex rides a single bone.** The DS picks the matrix with `MTX_RESTORE`, through the group's matrix list and the matrix→bone map. The editor shows a "1 bone a vertex" view, and the writer puts each vertex on its heaviest bone.
- **The game's skeleton is kept** (16 bones, same order and names), so every animation in the game still works. That is why there is no "keep proportions" mode: the game's BCAs move every bone.
- **The game's materials and textures are kept by name.** The game looks them up that way: the eyes' blinking (BTP), hiding the cap… A game texture that you replace keeps its name.
- **Textures**: pictures are converted to 256 colours (format 4), or to A3I5 when they are partly see-through.
- **Compact display lists**: `VTX_10` vertices, and UVs and normals only when they change. The file is packed with LZ77 under the `LZ77` header, like the game's own.
- **Shared animations** (`wait`, `run`…) carry Mario's proportions on every bone. The viewer takes the motion from them and leaves Wario and Yoshi with their own proportions.
- **Luigi** has `_1` (plain) and `_2` (see-through, for the vanish cap) textures. The viewer shows `_1`; the saved file is not changed.

### Game memory

The game keeps each character's unpacked BMD in its *game heap*. It has about 370 KB free for everything, and an imported model of thousands of triangles does not fit: the game reaches `Crash()` when it loads the level.

`walk_window.exe` creates that heap as `0x3b000 + SM64DS_HUB_HEAP_EXTRA`, just before `mHeap::Heap_t::InitializeGameHeap`, and takes it out of a 32 MB root heap. In **MY MODS → GAME MEMORY**, the Mod Creator changes that base size in the exe:

- Options: original, +2, +8 or +16 MB.
- It changes **one single value** (`add eax, imm32`).
- It keeps a copy of the original as `walk_window.exe.heap-orig`.

If the game updates, press it again. To play online, all players should use the same memory size.

## Building from source

```bash
npm install
```

```bash
npm start
```

```bash
npm run dist
```

`npm start` builds the interface and opens the app. `npm run dist` produces `dist/SM64DSModCreator.exe` (portable).

## Status

In development. Not yet tested in depth inside the game with imported models.

## Support the SM64DS PC port

The port this tool works with is made by **tangos**. If you enjoy it, support his work on Patreon: **[patreon.com/the_tango](https://www.patreon.com/cw/the_tango)**. Download the port at [tangos.dev/downloads](https://tangos.dev/downloads).

## Support MaryNCRT Projects

This mod creator is made by **MaryNCRT Projects**, which builds free, open-source native PC ports of classic games through clean-room reverse engineering. Everything is and always will be free.

If you would like to help, you can support the work on Patreon: **[patreon.com/MaryNCRTProjects](https://www.patreon.com/cw/MaryNCRTProjects)**

Contributions fund research and reverse engineering, new ports and features, the preservation of games from discontinued platforms, and the maintenance of the ports already released, including the AI tools used in development, which shortens the wait between updates. Supporters are acknowledged in [SPONSORS.md](https://github.com/MaryNCRT/.github/blob/main/SPONSORS.md), only with their permission.

## License

GPL-2.0-or-later (see `LICENSE`). It contains code from the UMK3 port's launcher and, through it, from Blender.

Super Mario 64 DS belongs to Nintendo. This project is not affiliated with Nintendo and includes none of its data.
