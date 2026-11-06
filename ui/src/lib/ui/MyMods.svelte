<script>
    /* MY MODS: the mod being made -- its mod.json fields and the ROM files
     * it replaces -- saved into mods/<id>/ beside the launcher's own (it
     * goes last in mods/order.json; switching it on is the launcher's), and
     * the mods already in the game's folder, with whether the launcher has
     * them on. A mod made here can be opened again to keep editing it: its
     * files and the editor's settings (creator/) come back into the draft. */
    import { onMount } from 'svelte';
    import { app, tx, draft, dropFile, saveCfg } from '#lib/app.svelte.js';
    import { api } from '#lib/platform.js';
    import { selectBlip, doneChord, failChord } from '#lib/sound.js';
    import { BUDGET } from '#lib/sm64/build.js';
    import { lz77 } from '#lib/sm64/bmd.js';
    /* the size the game's heap will hold: the BMD unpacked */
    const heapSize = b => b.rawSize ?? lz77(b).length;

    let mods = $state([]);
    let msg = $state(''), bad = $state(false), busy = $state(false);
    const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
    const files = $derived(Object.entries(draft.files));
    const key = p => p.replace(/[\\/]/g, '__');

    async function refresh() { mods = await api.modsList(); heap = await api.heapState(); }
    /* the game heap, in walk_window.exe itself (lib/gamepatch.js) */
    let heap = $state(null);
    async function setHeap(mb) {
        selectBlip();
        try { heap = await api.heapSet(mb * 1024 * 1024); doneChord(); }
        catch (e) { msg = String(e.message || e); bad = true; failChord(); }
    }

    function suggestId() {
        if (draft.id) return;
        draft.id = (draft.name || 'mi-mod').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mi-mod';
    }

    async function save() {
        selectBlip();
        msg = ''; bad = false;
        suggestId();
        if (!ID.test(draft.id)) { msg = tx('mdIdBad'); bad = true; failChord(); return; }
        if (!files.length) { msg = tx('mdNone'); bad = true; failChord(); return; }
        const warn = '';
        busy = true;
        try {
            const out = {}, creator = {};
            for (const [p, x] of files) {
                out[p] = x.bytes;
                for (const [n, b] of Object.entries(x.creator || {})) creator[key(p) + '.' + n] = b;
                creator[key(p) + '.what'] = new TextEncoder().encode(x.what || '');
            }
            const r = await api.modsWrite(draft.id, { name: draft.name || draft.id, version: draft.version, authors: draft.author ? [draft.author] : [], summary: draft.summary }, out, creator);
            await saveCfg({ author: draft.author, maxTex: draft.maxTex });
            draft.saved = r.dir;
            msg = tx('mdSaved') + ' ' + r.dir + '. ' + tx('mdSavedNote') + (warn ? ' ' + warn : '');
            bad = !!warn;
            doneChord();
            await refresh();
        } catch (e) {
            msg = String((e && e.message) || e); bad = true; failChord();
        } finally { busy = false; }
    }

    /* a mod made here, back into the draft */
    async function edit(m) {
        selectBlip();
        const f = {};
        for (const p of m.files) {
            const bytes = await api.modsRead(m.id, 'files/' + p);
            if (!bytes) continue;
            const creator = {};
            for (const n of ['import.json', 'import.source']) {
                const b = await api.modsRead(m.id, 'creator/' + key(p) + '.' + n);
                if (b) creator[n] = b;
            }
            const w = await api.modsRead(m.id, 'creator/' + key(p) + '.what');
            f[p] = { bytes, what: w ? new TextDecoder().decode(w) : p, creator };
        }
        draft.files = f;
        draft.id = m.id;
        draft.name = (m.meta && m.meta.name) || m.id;
        draft.version = (m.meta && m.meta.version) || '1.0';
        draft.summary = (m.meta && m.meta.summary) || '';
        if (m.meta && m.meta.authors && m.meta.authors[0]) draft.author = m.meta.authors[0];
        msg = '';
    }
    function fresh() {
        selectBlip();
        draft.files = {}; draft.id = ''; draft.name = ''; draft.summary = ''; draft.version = '1.0'; draft.saved = '';
        msg = '';
    }

    onMount(refresh);
</script>

<div class="mods">
    <section class="paper draft">
        <h2>{tx('mdTitle')}</h2>
        <div class="grid">
            <label><span class="lbl">{tx('mdName')}</span><input class="edt" bind:value={draft.name} onblur={suggestId} spellcheck="false"></label>
            <label><span class="lbl">{tx('mdId')}</span><input class="edt" class:badid={draft.id && !ID.test(draft.id)} bind:value={draft.id} spellcheck="false"></label>
            <label><span class="lbl">{tx('mdAuthor')}</span><input class="edt" bind:value={draft.author} spellcheck="false"></label>
            <label><span class="lbl">{tx('mdVersion')}</span><input class="edt" bind:value={draft.version} spellcheck="false"></label>
            <label class="wide"><span class="lbl">{tx('mdSummary')}</span><input class="edt" bind:value={draft.summary}></label>
            <label class="wide" title={tx('mdTexMaxNote')}><span class="lbl">{tx('mdTexMax')}</span>
                <select class="sel" bind:value={draft.maxTex}>{#each [64, 128, 256] as s}<option value={s}>{s} × {s}</option>{/each}</select>
            </label>
        </div>
        <h3>{tx('mdFiles')}</h3>
        {#if files.length}
            <ul class="files">
                {#each files as [p, x]}
                    <li><span class="path">{p}</span><span class="what">{x.what}</span><span class="size">{(heapSize(x.bytes) / 1024).toFixed(1)} KB</span>
                        <button class="btn" onclick={() => { selectBlip(); dropFile(p); }}>{tx('mdDrop')}</button></li>
                {/each}
            </ul>
        {:else}<p class="note">{tx('mdNone')}</p>{/if}
        <div class="row">
            <button class="btn big" disabled={busy || !files.length} onclick={save}>{tx('mdSave')}</button>
            <button class="btn" onclick={fresh}>{tx('mdNew')}</button>
            {#if draft.saved}<button class="btn" onclick={() => api.modsOpen(draft.id)}>{tx('mdOpen')}</button>{/if}
        </div>
        {#if msg}<p class="note" class:err={bad}>{msg}</p>{/if}
    </section>

    <section class="paper list">
        <h2>{tx('mdList')}</h2>
        <ul>
            {#each mods as m}
                <li class:on={m.enabled}>
                    <div class="head">
                        <span class="nm">{(m.meta && m.meta.name) || m.id}</span>
                        <span class="ver">{m.meta && m.meta.version ? 'v' + m.meta.version : ''}</span>
                    </div>
                    <span class="lbl small">{m.id}{m.meta && m.meta.authors && m.meta.authors.length ? ' · ' + m.meta.authors.join(', ') : ''}</span>
                    <span class="state" class:ok={m.enabled}>{m.enabled ? tx('mdEnabled') : tx('mdDisabled')}</span>
                    {#if m.ours}<span class="lbl small">{tx('mdOurs')} · {m.files.length} {tx('mdFiles').toLowerCase()}</span>{/if}
                    <div class="pair">
                        {#if m.ours}<button class="btn" onclick={() => edit(m)}>{tx('mdEditThis')}</button>{/if}
                        <button class="btn" onclick={() => api.modsOpen(m.id)}>{tx('mdOpen')}</button>
                    </div>
                </li>
            {/each}
        </ul>
        {#if app.launcher}<button class="btn" onclick={() => { selectBlip(); api.openLauncher(); }}>{tx('mLauncher')}</button>{/if}
        <h3>{tx('hpTitle')}</h3>
        {#if heap && heap.ok}
            <p class="note">{tx('hpNow')}: {(heap.size / 1024).toFixed(0)} KB ({heap.extra ? '+' + (heap.extra / 1048576).toFixed(0) + ' MB' : tx('hpRom')})</p>
            <div class="pair">
                {#each [0, 2, 8, 16] as mb}<button class="btn" class:hot={heap.extra === mb * 1048576} onclick={() => setHeap(mb)}>{mb ? '+' + mb + ' MB' : tx('hpRom')}</button>{/each}
            </div>
            <p class="note">{tx('hpNote')}</p>
        {:else if heap}<p class="note err">{heap.why}</p>{/if}
    </section>
</div>

<style>
    .mods { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: calc(var(--u) * 1); }
    section { padding: calc(var(--u) * 1.4); min-height: 0; min-width: 0; display: flex; flex-direction: column; overflow-y: auto; overflow-x: hidden; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: calc(var(--u) * .8) calc(var(--u) * 1.2); }
    .grid label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .grid .edt, .grid .sel { width: 100%; flex: none; }
    .grid .wide { grid-column: 1 / -1; }
    .edt.badid { border-color: var(--red); }
    h3 { margin-top: calc(var(--u) * 1.4); }
    .files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--u) * .4); }
    .files li { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto auto; gap: calc(var(--u) * .6); align-items: center;
        background: var(--well); border: 2px solid var(--line); border-radius: var(--r-sm); padding: calc(var(--u) * .4) calc(var(--u) * .6); }
    .path { font-family: var(--font-plain); font-size: calc(var(--t) * 1.25); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .what, .size { font-size: calc(var(--t) * 1.1); color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row { display: flex; gap: calc(var(--u) * .8); align-items: center; margin-top: calc(var(--u) * 1.4); }
    .err { color: var(--bad-text); }
    .list ul { list-style: none; margin: 0 0 calc(var(--u) * 1); padding: 0; display: flex; flex-direction: column; gap: calc(var(--u) * .6); }
    .list li { display: flex; flex-direction: column; gap: 3px; background: var(--well); border: 2px solid var(--line); border-radius: var(--r-sm); padding: calc(var(--u) * .6); }
    .list li.on { border-color: var(--ok); }
    .head { display: flex; justify-content: space-between; gap: 8px; }
    .nm { font-family: var(--font); color: var(--ink); font-size: calc(var(--t) * 1.6); }
    .ver, .small { font-size: calc(var(--t) * 1.1); color: var(--dim); }
    .state { font-size: calc(var(--t) * 1.15); color: var(--dim); }
    .state.ok { color: var(--ok); }
    .pair { display: flex; gap: calc(var(--u) * .4); margin-top: 4px; }
    .pair .btn { flex: 1; }
    .size.big { color: var(--bad-text); font-weight: bold; }
</style>
