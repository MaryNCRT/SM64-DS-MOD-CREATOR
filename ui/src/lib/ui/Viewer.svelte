<script>
    /* The model viewer: a model of the game read from the user's own ROM
     * (rom.read: the mod being made first, so what is shown is what the
     * game will draw), on its bones, playing the game's animations, drawn
     * as the MK3 viewer draws a fighter -- textures, plain, weights, wire,
     * the rig, the floor, Blender's camera. A character's head (its own
     * BMD) rides the body's face bone. On the side: the model's bones and
     * textures (each can be changed for a picture: the BMD is written again
     * with it, in a DS format), and the editor -- REPLACE MODEL with an
     * FBX / GLB / OBJ, or EDIT MODEL on the one shown -- and the exports. */
    import { onMount, onDestroy } from 'svelte';
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { app, tx, draft, rom, putFile, dropFile, pending } from '#lib/app.svelte.js';
    import { api } from '#lib/platform.js';
    import { hoverBlip, selectBlip, doneChord, failChord } from '#lib/sound.js';
    import { framePose, framePoseBlend, posedVerts, skinPositions } from '#lib/mods/rig.js';
    import { makeFloor, placeFloor, weightColors, applyLook, makeRigLines, poseRigLines } from '#lib/mods/viewkit.js';
    import { ViewNav } from '#lib/mods/viewnav.js';
    import { decodePicture } from '#lib/mods/image.js';
    import { packSource, unpackSource } from '#lib/mods/modelin.js';
    import { CHARACTERS, loadModel, animsFor, headBone } from '#lib/sm64/fighter.js';
    import { bmdWithTextures, bmdFromImport, bmdWithoutTextures, bmdEmpty, checkSize, sizeWarning, BUDGET } from '#lib/sm64/build.js';
    import { exportModel, asImportFile, pngOfPicture } from '#lib/sm64/desc.js';
    import ModelImport from './ModelImport.svelte';

    let { mode = 'chars' } = $props();

    let host = $state();
    let busy = $state(false), err = $state(''), info = $state('');
    let chi = $state(0);                     /* the character */
    let part = $state('body');               /* 'body' or a head's path */
    let headPick = $state(0);                /* the head drawn on the body */
    let query = $state(''), modelPath = $state('');
    let f = $state.raw(null), head = $state.raw(null);
    let clip = $state(0), frame = $state(0), playing = $state(false), loop = $state(true), smooth = $state(true), speed = $state(1);
    const SPEEDS = [0.25, 0.5, 1, 1.5, 2];
    let look = $state({ wire: false, solid: false, weights: false });
    let showRig = $state(false), showFloor = $state(true);
    let tab = $state('tex');
    let expFormat = $state('glb'), expAnims = $state('all');
    let importing = $state(null);            /* { f, file, path, saved, picks } */
    let thumbs = $state({});
    let viewName = $state('');

    let renderer, scene, camera, controls, nav, raf, floor, rigLines, root, meshes = [], headMeshes = [], looksEl;
    let blendT = 0, acc = 0, last = 0, framed = false;

    const ch = $derived(CHARACTERS[chi]);
    /* the file the side works on */
    const target = $derived(mode === 'chars' ? (part === 'body' ? ch.body : part) : modelPath);
    const tf = $derived(mode === 'chars' && part !== 'body' ? head : f);
    const models = $derived(app.files.filter(p => /\.bmd$/i.test(p) && (!query || p.toLowerCase().includes(query.toLowerCase()))).slice(0, 400));

    function setup() {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(window.devicePixelRatio);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.appendChild(renderer.domElement);
        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(35, 1, 0.05, 20000);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7050, 2.4));
        const sun = new THREE.DirectionalLight(0xffffff, 1.3);
        sun.position.set(1, 2, 3);
        scene.add(sun);
        nav = new ViewNav({ host, renderer, controls, persp: camera, onLabel: t => { viewName = t; }, onCamera: c => { camera = c; },
            names: { front: tx('nvFront'), back: tx('nvBack'), right: tx('nvRight'), left: tx('nvLeft'), top: tx('nvTop'), bottom: tx('nvBottom'),
                user: tx('nvUser'), persp: tx('nvPersp'), ortho: tx('nvOrtho') }, below: () => looksEl });
        nav.gizmo.title = tx('nvKeys');
        floor = makeFloor();
        for (const m of [].concat(floor.material)) m.color && m.color.setHex(0x5a2e0e);
        rigLines = makeRigLines();
        scene.add(floor, rigLines);
        new ResizeObserver(fit).observe(host);
        loop_();
    }
    function fit() {
        if (!renderer || !host) return;
        renderer.setSize(host.clientWidth, host.clientHeight, false);
        if (nav) nav.resize();
    }
    function loop_(t = 0) {
        raf = requestAnimationFrame(loop_);
        const dt = Math.min(0.1, (t - last) / 1000);
        last = t;
        if (playing && f && clip > 0) {
            acc += dt;
            if (acc >= 1 / (30 * speed)) {
                acc = 0;
                const c = f.clips[clip];
                if (frame < c.to - c.from) frame++;
                else if (loop) frame = 0;
                else playing = false;
            }
            if (smooth) { blendT = Math.min(1, acc * 30 * speed); pose(); }
        } else blendT = 0;
        controls && controls.update();
        renderer && renderer.render(scene, camera);
        nav && nav.draw();
    }

    /* ---------------------------------------------------------- drawing */

    const texCache = new Map();
    /* a material's texture as the DS samples it: repeat, or mirrored where
     * the material flips (the eyes) */
    function texOf(fi, bi) {
        const stem = fi.blockTex[bi], pic = fi.pictures[stem];
        if (!pic) return null;
        const m = fi.bmd.materials[fi.blockMat[bi]] || {};
        const key = fi.ch.body + '|' + stem + '|' + (m.flipS ? 1 : 0) + (m.flipT ? 1 : 0);
        if (!texCache.has(key)) {
            const t = new THREE.DataTexture(pic.rgba, pic.width, pic.height, THREE.RGBAFormat);
            t.flipY = false;
            t.colorSpace = THREE.SRGBColorSpace;
            t.wrapS = m.flipS ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
            t.wrapT = m.flipT ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
            t.magFilter = THREE.NearestFilter;
            t.needsUpdate = true;
            texCache.set(key, t);
        }
        return texCache.get(key);
    }
    /* a three.js texture for ModelImport's texture(stem) */
    async function texture(stem) {
        const fi = importing && importing.f;
        if (!fi) return null;
        const bi = fi.blockTex.indexOf(stem);
        if (bi >= 0) return texOf(fi, bi);
        const ti = fi.bmd.textures.findIndex(t => t.name === stem);
        if (ti < 0) return null;
        const pic = fi.pictures[stem];
        return pic ? texOf({ ...fi, blockTex: [stem], blockMat: [fi.bmd.materials.findIndex(m => m.texture === ti)] }, 0) : null;
    }

    function meshesOf(fi) {
        const out = [];
        const colors = weightColors(fi.weights, fi.topo.src.length);
        fi.topo.blocks.forEach((blk, bi) => {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fi.topo.src.length * 3), 3));
            g.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(fi.topo.uv), 2));
            g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            g.setIndex(new THREE.BufferAttribute(fi.topo.faces.slice(blk.first * 3, (blk.first + blk.count) * 3), 1));
            const m = fi.bmd.materials[fi.blockMat[bi]] || {};
            const map = texOf(fi, bi);
            const see = (m.alpha ?? 1) < 1;
            const mt = new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0xc8b090, side: m.cull === 3 ? THREE.DoubleSide : THREE.FrontSide,
                alphaTest: 0.5, transparent: see, opacity: m.alpha ?? 1 });
            /* the DS draws a model's layers (face, eyes, cap) on the same
             * surface, in order, with its decal mode; here each block is
             * drawn after and a hair in front of the one before */
            if (bi > 0) { mt.polygonOffset = true; mt.polygonOffsetFactor = -bi; mt.polygonOffsetUnits = -4 * bi; }
            applyLook(mt, look);
            const mesh = new THREE.Mesh(g, mt);
            mesh.renderOrder = (see ? 100 : 0) + bi;
            out.push(mesh);
        });
        return out;
    }

    function clear() {
        if (root) {
            root.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
            scene.remove(root);
        }
        root = null; meshes = []; headMeshes = [];
        for (const t of texCache.values()) t.dispose();
        texCache.clear();
    }

    function build() {
        clear();
        if (!f) return;
        root = new THREE.Group();
        meshes = meshesOf(f);
        for (const m of meshes) root.add(m);
        if (head) { headMeshes = meshesOf(head); for (const m of headMeshes) root.add(m); }
        scene.add(root);
        pose();
        const box = new THREE.Box3().setFromObject(root);
        placeFloor(floor, box, true);
        if (framed) return;
        framed = true;
        const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length() || 1;
        controls.target.copy(c);
        camera.near = size / 500;
        camera.far = size * 60;
        camera.position.set(c.x + size * 0.25, c.y + size * 0.12, c.z + size * 1.3);
        camera.updateProjectionMatrix();
        nav.reframed();
        nav.label();
    }

    function currentPose() {
        const c = f.clips[clip] || f.clips[0], at = c.from + Math.min(frame, c.to - c.from);
        const next = at < c.to ? at + 1 : loop ? c.from : at;
        return smooth && playing && blendT > 0 ? framePoseBlend(f.rig, at, next, blendT) : framePose(f.rig, at);
    }
    function setPos(list, pos) {
        for (const m of list) {
            m.geometry.attributes.position.array.set(pos);
            m.geometry.attributes.position.needsUpdate = true;
            m.geometry.computeVertexNormals();
            m.geometry.computeBoundingSphere();
        }
    }
    function pose() {
        if (!f || !meshes.length) return;
        const p = currentPose();
        setPos(meshes, posedVerts(f.rig, f.topo, p));
        if (head && headMeshes.length) placeHead(p, headMeshes, f);
        poseRigLines(rigLines, p, f.rig.bones.parent, showRig);
    }
    /* the head's own rest, carried by the body's face bone */
    function placeHead(p, list, body) {
        {
            const hb = headBone(body), at = hb >= 0 && p[hb] ? p[hb] : { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], T: [0, 0, 0] };
            const local = posedVerts(head.rig, head.topo, head.bind.pose);
            const out = new Float32Array(local.length);
            const { R, T } = at;
            for (let i = 0; i < local.length; i += 3) {
                const x = local[i], y = local[i + 1], z = local[i + 2];
                out[i] = x * R[0] + y * R[3] + z * R[6] + T[0];
                out[i + 1] = x * R[1] + y * R[4] + z * R[7] + T[1];
                out[i + 2] = x * R[2] + y * R[5] + z * R[8] + T[2];
            }
            setPos(list, out);
        }
    }
    $effect(() => { clip; frame; showRig; pose(); });
    $effect(() => { const l = { ...look }; for (const m of [...meshes, ...headMeshes]) applyLook(m.material, l); });
    $effect(() => { if (floor) floor.visible = showFloor; });

    /* ---------------------------------------------------------- loading */

    async function load() {
        busy = true; err = ''; playing = false;
        const keepClip = f && f.clips[clip] ? f.clips[clip].name : null;
        try {
            if (mode === 'chars') {
                const tmp = await loadModel(rom, ch, []);
                f = await loadModel(rom, ch, animsFor(app.files, ch.body, tmp.rig.bones.num, ch.prefix));
                const hp = ch.heads[Math.min(headPick, ch.heads.length - 1)];
                head = hp ? await loadModel(rom, { id: ch.id + '_head', name: ch.name, body: hp, heads: [], prefix: '' }, []) : null;
                if (part !== 'body' && part !== hp) {
                    /* a head that is not the one drawn: shown on the body too */
                    head = await loadModel(rom, { id: ch.id + '_head', name: ch.name, body: part, heads: [], prefix: '' }, []);
                }
            } else {
                if (!modelPath) { f = null; head = null; clear(); return; }
                const tmp = await loadModel(rom, { id: 'model', name: modelPath, body: modelPath, heads: [], prefix: '' }, []);
                const dir = modelPath.slice(0, modelPath.lastIndexOf('/') + 1);
                const anims = app.files.filter(p => p.startsWith(dir) && p.endsWith('.bca') && !p.slice(dir.length).includes('/'));
                f = anims.length ? await loadModel(rom, { id: 'model', name: modelPath, body: modelPath, heads: [], prefix: '' }, anims) : tmp;
                head = null;
            }
            const ci = keepClip ? f.clips.findIndex(c => c.name === keepClip) : -1;
            clip = ci >= 0 ? ci : (f.clips.findIndex(c => /^wait$|_wait$|^wait/.test(c.name)) > 0 ? f.clips.findIndex(c => /^wait$|_wait$|^wait/.test(c.name)) : 0);
            frame = 0;
            playing = clip > 0;
            build();
            await makeThumbs();
        } catch (e) {
            err = String((e && e.message) || e);
            f = null; head = null; clear();
        } finally {
            busy = false;
        }
    }
    function pickChar(i) { selectBlip(); chi = i; part = 'body'; framed = false; load(); }
    function pickPart(p) { selectBlip(); part = p; if (p !== 'body') headPick = Math.max(0, ch.heads.indexOf(p)); load(); }
    function pickModel(p) { selectBlip(); modelPath = p; framed = false; load(); }

    /* ---------------------------------------------------------- textures */

    async function makeThumbs() {
        const t = {};
        const fi = tf;
        if (!fi) { thumbs = t; return; }
        for (const tex of fi.bmd.textures) {
            const pic = fi.pictures[tex.name];
            if (!pic) continue;
            const png = await pngOfPicture(pic);
            t[tex.name] = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
        }
        for (const u of Object.values(thumbs)) URL.revokeObjectURL(u);
        thumbs = t;
    }
    async function replaceTex(ti) {
        selectBlip();
        const got = await api.pickFile('picture');
        if (!got) return;
        const pic = await decodePicture(got.bytes).catch(() => null);
        if (!pic) { err = tx('vwNotPicture'); failChord(); return; }
        try {
            busy = true;
            const bytes = checkSize(bmdWithTextures(tf, { [ti]: pic }, { maxTex: draft.maxTex }));
            const prev = draft.files[target];
            putFile(target, bytes, (prev ? prev.what + ' + ' : '') + tx('vwTexPart') + ' ' + tf.bmd.textures[ti].name, prev ? prev.creator : {});
            doneChord();
            await load();
        } catch (e) { err = String(e.message || e); failChord(); busy = false; }
    }
    async function removeTex(ti) {
        selectBlip();
        try {
            busy = true;
            const bytes = bmdWithoutTextures(tf, [ti]);
            const prev = draft.files[target];
            putFile(target, bytes, (prev ? prev.what + ' + ' : '') + tx('vwTexRemoved') + ' ' + tf.bmd.textures[ti].name, prev ? prev.creator : {});
            doneChord();
            await load();
        } catch (e) { err = String(e.message || e); failChord(); busy = false; }
    }
    /* the character's heads drawn as nothing: a body that brings its own */
    async function dropHeads() {
        selectBlip();
        try {
            busy = true;
            for (const h of ch.heads) {
                const hf = await loadModel({ read: p => rom.readGame(p) }, { id: 'h', name: '', body: h, heads: [], prefix: '' }, []);
                putFile(h, bmdEmpty(hf), tx('vwHeadDropped'), {});
            }
            doneChord();
            await load();
        } catch (e) { err = String(e.message || e); failChord(); busy = false; }
    }
    async function keepHeads() {
        selectBlip();
        for (const h of ch.heads) dropFile(h);
        await load();
    }
    const headsDropped = $derived(mode === 'chars' && ch.heads.every(h => draft.files[h] && draft.files[h].what === tx('vwHeadDropped')));
    async function savePng(name) {
        selectBlip();
        const pic = tf.pictures[name];
        if (!pic) return;
        await api.saveFile(name + '.png', { [name + '.png']: await pngOfPicture(pic) });
    }
    async function revert() {
        selectBlip();
        dropFile(target);
        await load();
    }

    /* ---------------------------------------------------------- editor */

    /* the model the editor works on: a head stood on the body's face bone
     * (fighter.js o.attach), so a head brought in is fitted upright where
     * the game draws it */
    async function editable() {
        if (mode !== 'chars' || part === 'body' || !f) return tf;
        const hb = headBone(f);
        return loadModel(rom, { id: ch.id + '_head', name: ch.name, body: part, heads: [], prefix: '' }, [], { attach: hb >= 0 ? f.bind.pose[hb] : null });
    }
    async function openImport(kind) {
        selectBlip();
        err = '';
        const ef = await editable();
        let file = null, saved = null, picks = null;
        if (kind === 'file') file = await api.pickFile('model');
        else if (kind === 'saved') {
            const c = draft.files[target] && draft.files[target].creator;
            const st = c && c['import.json'] && JSON.parse(new TextDecoder().decode(c['import.json']));
            const src = c && c['import.source'] && unpackSource(c['import.source']);
            if (!st || !src) return;
            file = src.file; saved = st; picks = src.picks;
        } else {
            /* EDIT MODEL: the game's model (or the mod's) as a GLB */
            busy = true;
            try { file = await asImportFile(ef); } finally { busy = false; }
        }
        if (!file) return;
        importing = { f: ef, file, path: target, saved, picks, fresh: kind === 'file', companion: null };
    }
    /* the part not being edited, drawn beside it as a reference, with a
     * button that switches the editor to it */
    function companionFor(fi) {
        if (mode !== 'chars' || !f || !head) return null;
        const body = f;
        if (fi === body) return {
            label: tx('imEditHead'),
            build: () => meshesOf(head),
            pose: (p, list) => placeHead(p, list, body),
            select: () => switchPart(head.ch.body),
        };
        /* the head's editor works in the head's space: the body put there
         * through the face bone's inverse, at rest */
        return {
            label: tx('imEditBody'),
            build: () => meshesOf(body),
            pose: (_p, list) => {
                const hb = headBone(body), rest = body.bind.pose;
                const at = hb >= 0 ? rest[hb] : { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], T: [0, 0, 0] };
                const R = at.R, T = at.T, pos = posedVerts(body.rig, body.topo, rest), out = new Float32Array(pos.length);
                for (let i = 0; i < pos.length; i += 3) {
                    const x = pos[i] - T[0], y = pos[i + 1] - T[1], z = pos[i + 2] - T[2];
                    /* p = q R + T, so q = (p - T) R^T */
                    out[i] = x * R[0] + y * R[1] + z * R[2];
                    out[i + 1] = x * R[3] + y * R[4] + z * R[5];
                    out[i + 2] = x * R[6] + y * R[7] + z * R[8];
                }
                setPos(list, out);
            },
            select: () => switchPart('body'),
        };
    }
    /* the editor on the other part: closed and opened again on it */
    async function switchPart(p) {
        importing = null;
        part = p;
        if (p !== 'body') headPick = Math.max(0, ch.heads.indexOf(p));
        await load();
        await openImport('game');
    }

    async function applyImport({ r, mdl, settings, file, picks }) {
        const it = importing;
        if (!it) return;
        try {
            busy = true;
            const out = bmdFromImport(it.f, { r, mdl }, { maxTex: draft.maxTex });
            const creator = {
                'import.json': new TextEncoder().encode(JSON.stringify(settings)),
                'import.source': packSource(file, picks),
            };
            const what = tx('imTitle') + ' · ' + file.name + ' (' + out.tris + ' tris)';
            putFile(it.path, out.bytes, what, creator);
            if (mode === 'chars' && ch.heads.includes(it.path)) {
                /* a new head is every head the game swaps in (cap and no
                 * cap), so the game's own never shows again */
                for (const h of ch.heads) if (h !== it.path) putFile(h, out.bytes, what, {});
            } else if (mode === 'chars' && it.path === ch.body && it.fresh) {
                /* a new body brings its own head: the game's heads go,
                 * unless one of the user's own is already in the mod */
                for (const h of ch.heads) {
                    const d = draft.files[h];
                    if (d && d.what !== tx('vwHeadDropped')) continue;
                    const hf = await loadModel({ read: p => rom.readGame(p) }, { id: 'h', name: '', body: h, heads: [], prefix: '' }, []);
                    putFile(h, bmdEmpty(hf), tx('vwHeadDropped'), {});
                }
            }
            importing = null;
            doneChord();
            await load();
        } catch (e) {
            failChord();
            busy = false;
            return String((e && e.message) || e);
        }
    }

    /* ---------------------------------------------------------- export */

    async function doExport() {
        selectBlip();
        if (!tf) return;
        busy = true;
        try {
            /* the T-pose first (clip 0, one frame): Blender opens a GLB on its
             * first animation, so the model comes in standing in T */
            const clips = expAnims === 'all' ? f.clips.map((_, i) => i) : expAnims === 'clip' && clip > 0 ? [0, clip] : [];
            /* a head upright, where the game draws it (its own space hangs
             * off the face bone, turned) -- as the editor has it */
            const files = await exportModel(tf === f ? f : await editable(), expFormat, tf === f ? clips : []);
            const main = Object.keys(files)[0];
            await api.saveFile(main, files);
        } catch (e) { err = String(e.message || e); failChord(); }
        finally { busy = false; }
    }

    const headLabel = h => (h.includes('nocap') ? tx('vwHeadNocap') : h.includes('cap') ? tx('vwHeadCap') : tx('vwHead'));
    const boneRows = $derived(tf ? tf.labels.map((n, i) => ({ i, n, role: tf.names[i], parent: tf.rig.bones.parent[i] })) : []);

    onMount(() => { setup(); if (mode === 'chars') load(); });
    onDestroy(() => {
        cancelAnimationFrame(raf);
        clear();
        nav && nav.dispose();
        renderer && renderer.dispose();
        for (const u of Object.values(thumbs)) URL.revokeObjectURL(u);
    });
</script>

<div class="viewer">
    <section class="main paper">
        <div class="top">
            {#if mode === 'chars'}
                {#each CHARACTERS as c, i}
                    <button class="btn" class:hot={chi === i} onclick={() => pickChar(i)} onmouseenter={hoverBlip}>{c.name}</button>
                {/each}
                <span class="grow"></span>
                <span class="lbl">{tx('vwPart')}</span>
                <select class="sel part" value={part} onchange={e => pickPart(e.currentTarget.value)}>
                    <option value="body">{tx('vwBody')}</option>
                    {#each ch.heads as h}<option value={h}>{headLabel(h)}</option>{/each}
                </select>
            {:else}
                <input class="edt" placeholder={tx('vwModelSearch')} bind:value={query} spellcheck="false">
                <select class="sel wide" value={modelPath} onchange={e => pickModel(e.currentTarget.value)}>
                    <option value="">{models.length} .bmd</option>
                    {#each models as p}<option value={p}>{p}</option>{/each}
                </select>
            {/if}
        </div>
        <div class="view" bind:this={host}>
            <div class="vname">{viewName}</div>
            <div class="looks" bind:this={looksEl}>
                <button class="eye wide" class:hot={!look.solid && !look.weights} onclick={() => { look.solid = false; look.weights = false; }}>{tx('imLookTex')}</button>
                <button class="eye wide" class:hot={look.solid} onclick={() => { look.solid = !look.solid; look.weights = false; }}>{tx('imLookSolid')}</button>
                <button class="eye wide" class:hot={look.weights} onclick={() => { look.weights = !look.weights; look.solid = false; }}>{tx('imLookWeights')}</button>
                <button class="eye wide" class:hot={look.wire} onclick={() => look.wire = !look.wire}>{tx('vwWire')}</button>
                <button class="eye wide" class:hot={showRig} onclick={() => showRig = !showRig}>{tx('imLookRig')}</button>
                <button class="eye wide" class:hot={showFloor} onclick={() => showFloor = !showFloor}>{tx('imLookFloor')}</button>
            </div>
            {#if busy}<div class="msg">{tx('vwLoading')}</div>{:else if err}<div class="msg bad">{err}</div>
            {:else if !f && mode === 'models'}<div class="msg">{tx('dModels')}</div>{/if}
            {#if f}<div class="info">{f.rig.bones.num} {tx('vwBones').toLowerCase()} · {f.rig.numVerts} verts · {f.topo.faces.length / 3} tris{head ? ' + ' + head.topo.faces.length / 3 : ''}{pending(target) ? ' · ' + tx('vwPending') : ''}</div>{/if}
        </div>
        {#if f}
            <div class="play">
                <select class="sel clip" value={clip} onchange={e => { clip = Number(e.currentTarget.value); frame = 0; playing = clip > 0; }}>
                    {#each f.clips as c, i}<option value={i}>{c.name}{i ? ' (' + (c.to - c.from + 1) + ')' : ''}</option>{/each}
                </select>
                {#if clip > 0}
                    <button class="btn" onclick={() => { selectBlip(); if (!playing && frame >= f.clips[clip].to - f.clips[clip].from) frame = 0; playing = !playing; }}>{playing ? tx('vwPause') : tx('vwPlay')}</button>
                    <label class="chk"><input type="checkbox" bind:checked={loop}><span>{tx('vwLoop')}</span></label>
                    <label class="chk"><input type="checkbox" bind:checked={smooth}><span>{tx('vwSmoothAnims')}</span></label>
                    <input type="range" min="0" max={f.clips[clip].to - f.clips[clip].from} bind:value={frame}>
                    <span class="lbl">{tx('vwFrame')} {frame + 1}</span>
                    <select class="sel speed" bind:value={speed}>{#each SPEEDS as v}<option value={v}>{v}x</option>{/each}</select>
                {:else}
                    <span class="lbl">{f.clips.length - 1} {tx('vwAnimsOf').toLowerCase()}</span>
                {/if}
            </div>
        {/if}
    </section>

    <aside class="side paper">
        <div class="tabs">
            <button class="btn" class:hot={tab === 'tex'} onclick={() => { selectBlip(); tab = 'tex'; }}>{tx('vwTexList')}</button>
            <button class="btn" class:hot={tab === 'edit'} onclick={() => { selectBlip(); tab = 'edit'; }}>{tx('vwEdit')}</button>
            <button class="btn" class:hot={tab === 'info'} onclick={() => { selectBlip(); tab = 'info'; }}>{tx('vwBones')}</button>
        </div>
        <div class="file" title={target}>{target || '—'}</div>
        {#if tf}
            {#if tab === 'tex'}
                <ul class="texs">
                    {#each tf.bmd.textures as t, ti}
                        <li>
                            <div class="pic">{#if thumbs[t.name]}<img src={thumbs[t.name]} alt="">{/if}</div>
                            <div class="what">
                                <span class="nm">{t.name}</span>
                                <span class="lbl small">{t.width}×{t.height} · {['', 'A3I5', '4 col', '16 col', '256 col', '4x4', 'A5I3', 'direct'][t.format]}</span>
                                <div class="pair">
                                    <button class="btn" onclick={() => replaceTex(ti)}>{tx('vwTexReplace')}</button>
                                    <button class="btn" onclick={() => removeTex(ti)} title={tx('vwTexRemoveNote')}>{tx('vwTexRemove')}</button>
                                    <button class="btn" onclick={() => savePng(t.name)}>PNG</button>
                                </div>
                            </div>
                        </li>
                    {/each}
                </ul>
                <p class="note">{tx('mdTexMaxNote')}</p>
            {:else if tab === 'edit'}
                <div class="col">
                    <button class="btn big2" onclick={() => openImport('file')}>{tx('vwReplace')}</button>
                    <p class="note">{tx('vwReplaceNote')}</p>
                    <button class="btn big2" onclick={() => openImport('game')}>{tx('vwEdit')}</button>
                    <p class="note">{tx('vwEditNote')}</p>
                    {#if draft.files[target] && draft.files[target].creator && draft.files[target].creator['import.json']}
                        <button class="btn big2" onclick={() => openImport('saved')}>{tx('vwEditSaved')}</button>
                    {/if}
                    {#if mode === 'chars'}
                        {#if headsDropped}
                            <button class="btn big2" onclick={keepHeads}>{tx('vwHeadKeep')}</button>
                        {:else}
                            <button class="btn big2" onclick={dropHeads}>{tx('vwHeadDrop')}</button>
                        {/if}
                        <p class="note">{tx('vwHeadDropNote')}</p>
                    {/if}
                    {#if pending(target)}
                        <span class="lbl">{tx('imSize')}: {((pending(target).rawSize ?? pending(target).length) / 1024).toFixed(0)} KB</span>
                        <div class="pend">
                            <span class="lbl">{tx('vwPending')}: {draft.files[target].what}</span>
                            <button class="btn" onclick={revert}>{tx('vwTexRevert')}</button>
                        </div>
                    {/if}
                    <h3>{tx('vwExport')}</h3>
                    <div class="pair">
                        {#each [['glb', 'vwExpGlb'], ['fbx', 'vwExpFbx'], ['obj', 'vwExpObj']] as [k, l]}
                            <button class="btn" class:hot={expFormat === k} onclick={() => { selectBlip(); expFormat = k; }}>{tx(l)}</button>
                        {/each}
                    </div>
                    {#if expFormat !== 'obj' && tf === f}
                        <select class="sel" bind:value={expAnims}>
                            <option value="all">{tx('vwExpAll')}</option>
                            <option value="clip">{tx('vwExpClip')}</option>
                            <option value="none">{tx('vwExpNone')}</option>
                        </select>
                    {/if}
                    <button class="btn" onclick={doExport} disabled={busy}>{tx('vwExport')}</button>
                </div>
            {:else}
                <ul class="bones">
                    {#each boneRows as b}
                        <li><span class="num">{b.i}</span><span class="nm">{b.n}</span><span class="lbl small">{b.role.startsWith('bone_') ? '' : b.role}</span></li>
                    {/each}
                </ul>
                <p class="note">{tf.bmd.materials.length} {tx('vwMats').toLowerCase()} · {tf.bmd.textures.length} {tx('vwTexList').toLowerCase()} · scaleShift {tf.bmd.scaleShift}</p>
            {/if}
        {/if}
    </aside>
</div>

{#if importing}
    <ModelImport f={importing?.f} file={importing?.file} {texture} outfit={null} saved={importing?.saved} picks={importing?.picks} fresh={importing?.fresh} companion={importing?.companion}
        onApply={applyImport} onClose={() => { importing = null; }} />
{/if}

<style>
    .viewer { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) calc(var(--u) * 30); gap: calc(var(--u) * 1); }
    .main { display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; padding: calc(var(--u) * .9); gap: calc(var(--u) * .7); }
    .top { display: flex; align-items: center; gap: calc(var(--u) * .6); min-width: 0; }
    .top .btn { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .top .grow { flex: 1; }
    .top .part { flex: 0 1 calc(var(--u) * 18); min-width: calc(var(--u) * 9); }
    .top .wide { flex: 2; }
    .view { position: relative; flex: 1; min-height: 0; border-radius: var(--r-md); overflow: hidden; border: 3px solid var(--wood-ink);
        background: var(--art-sky, linear-gradient(#6680ff 20%, #a2e6ff)) center / cover; }
    .view :global(canvas) { width: 100%; height: 100%; display: block; }
    .looks { position: absolute; right: calc(var(--u) * .6); top: calc(var(--u) * .6); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: calc(var(--u) * .3); max-width: 75%; }
    .info, .vname { position: absolute; left: calc(var(--u) * .8); color: #fff; text-shadow: 0 1px 2px #003; font-size: calc(var(--t) * 1.25); pointer-events: none; }
    .info { bottom: calc(var(--u) * 2.6); font-family: var(--font-plain); }
    .vname { bottom: calc(var(--u) * .5); }
    .msg { position: absolute; inset: 0; display: grid; place-items: center; color: #fff; text-shadow: 0 1px 3px #003; font-family: var(--font); font-size: calc(var(--t) * 2); pointer-events: none; text-align: center; padding: 10%; }
    .msg.bad { color: #ffe0e0; }
    .play { display: flex; flex-wrap: wrap; align-items: center; gap: calc(var(--u) * .5) calc(var(--u) * .7); white-space: nowrap; min-width: 0; }
    .play .lbl { flex: none; min-width: calc(var(--u) * 9); }
    .play .clip { flex: 1 1 calc(var(--u) * 20); min-width: calc(var(--u) * 14); }
    .play .speed { flex: 0 0 calc(var(--u) * 7); }
    .play input[type=range] { flex: 2 1 calc(var(--u) * 14); min-width: calc(var(--u) * 10); }
    .side { display: flex; flex-direction: column; gap: calc(var(--u) * .6); min-height: 0; padding: calc(var(--u) * .9); }
    .tabs, .pair { display: flex; gap: calc(var(--u) * .4); }
    .tabs .btn, .pair .btn { flex: 1; padding: 0 calc(var(--u) * .4); font-size: calc(var(--t) * 1.25); }
    .file { font-family: var(--font-plain); font-size: calc(var(--t) * 1.15); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: rtl; text-align: left; }
    .texs, .bones { list-style: none; margin: 0; padding: 0; flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: calc(var(--u) * .5); }
    .texs li { display: flex; gap: calc(var(--u) * .6); background: var(--well); border: 2px solid var(--line); border-radius: var(--r-sm); padding: calc(var(--u) * .45); }
    .pic { flex: 0 0 calc(var(--u) * 7); height: calc(var(--u) * 7); display: grid; place-items: center; border-radius: var(--r-sm);
        background: repeating-conic-gradient(#e8d6a0 0 25%, #fff3cf 0 50%) 0 0 / 12px 12px; }
    .pic img { max-width: 100%; max-height: 100%; image-rendering: pixelated; }
    .what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: calc(var(--u) * .25); }
    .nm { color: var(--ink); font-family: var(--font-plain); font-size: calc(var(--t) * 1.3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .small { font-size: calc(var(--t) * 1.1); }
    .bones li { display: flex; gap: calc(var(--u) * .6); align-items: baseline; padding: 2px 4px; border-bottom: 1px dashed var(--line); }
    .bones .num { width: calc(var(--u) * 2.2); color: var(--dim); font-size: calc(var(--t) * 1.1); }
    .bones .nm { flex: 1; }
    .col { display: flex; flex-direction: column; gap: calc(var(--u) * .5); overflow-y: auto; min-height: 0; }
    .big2 { height: calc(var(--u) * 3.8); font-size: calc(var(--t) * 1.6); }
    .col h3 { margin: calc(var(--u) * .8) 0 0; }
    .pend { display: flex; flex-direction: column; gap: calc(var(--u) * .3); padding: calc(var(--u) * .5); background: rgba(216, 38, 44, .1); border: 2px dashed var(--red); border-radius: var(--r-sm); }
    .over { color: var(--bad-text); }
</style>
