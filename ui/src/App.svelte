<script>
    /* The window: the launcher's title plank and its wooden minimise and
     * close buttons, with a maximise button the launcher does not have
     * (double-click on the title does it too, F11 fullscreen); the menu of
     * planks on the left; the page on parchment. */
    import { onMount } from 'svelte';
    import { app, tx, boot, saveCfg, draft } from '#lib/app.svelte.js';
    import { api } from '#lib/platform.js';
    import { hoverBlip, selectBlip } from '#lib/sound.js';
    import Viewer from '#lib/ui/Viewer.svelte';
    import MyMods from '#lib/ui/MyMods.svelte';

    let ready = $state(false);
    let maxed = $state(false);
    const pending = $derived(Object.keys(draft.files).length);

    const MENU = [['chars', 'mChars', 'dChars'], ['models', 'mModels', 'dModels'], ['mods', 'mMods', 'dMods']];
    let hoverDesc = $state('');

    /* the launcher's art into the theme */
    function wear(art) {
        const s = document.documentElement.style;
        const url = n => (art[n] ? 'url("' + art[n] + '")' : null);
        const set = (v, n) => { const u = url(n); if (u) s.setProperty(v, u); };
        set('--art-plank', 'play_base.png');
        set('--art-paper', 'page_parchment.png');
        set('--art-title', 'page_title_blank.png');
        set('--art-min', 'title_min.png');
        set('--art-close', 'title_close.png');
        set('--art-pattern', 'pattern.png');
        set('--art-menu', 'dd_middle.png');
        if (art['gradient.png']) s.setProperty('--art-sky', url('gradient.png'));
        for (const [fam, n] of [['SM64DS Launcher', 'sm64ds_launcher.ttf'], ['SM64DS', 'sm64ds.ttf']])
            if (art[n]) {
                const f = new FontFace(fam, 'url("' + art[n] + '")');
                f.load().then(x => document.fonts.add(x)).catch(() => {});
            }
    }

    function go(p) { selectBlip(); app.page = p; }
    async function lang() { selectBlip(); app.lang = app.lang === 'ES' ? 'EN' : 'ES'; await saveCfg({ lang: app.lang }); }
    async function maximize() { selectBlip(); maxed = await api.maximize(); }
    function key(e) { if (e.key === 'F11') { e.preventDefault(); api.fullscreen(); } }

    onMount(async () => {
        await boot();
        const want = new URLSearchParams(location.search).get('page');
        if (want && MENU.some(m => m[0] === want)) app.page = want;
        wear(app.art);
        const st = await api.windowState();
        maxed = st.maximized;
        api.onWindowState(s => { maxed = s.maximized; });
        ready = true;
    });
</script>

<svelte:window onkeydown={key} />

<div class="pattern" class:still={!app.art['pattern.png']}></div>
<div class="shell">
    <header class="titlebar" ondblclick={maximize} role="presentation">
        <div class="plank"><span>SM64DS {tx('appTitle')}</span></div>
        <div class="drag"></div>
        <button class="lang" onclick={lang} title="Idioma / Language">{tx('ui')}</button>
        <div class="wbtns">
            <button class="wb min" onclick={() => { selectBlip(); api.minimize(); }} aria-label="Minimizar" title="Minimizar"><i></i></button>
            <button class="wb max" class:on={maxed} onclick={maximize} aria-label="Maximizar" title={maxed ? 'Restaurar' : 'Maximizar'}><i></i></button>
            <button class="wb close" onclick={() => api.close()} aria-label="Cerrar" title="Cerrar"><i></i></button>
        </div>
    </header>

    {#if !ready}
        <div class="center"><div class="paper msgbox">{tx('vwLoading')}</div></div>
    {:else if !app.root || !app.rom}
        <div class="center">
            <div class="paper msgbox">
                <h2>{tx('noRoot')}</h2>
                <p>{app.root && !app.rom ? tx('noRom') : tx('noRootNote')}</p>
                <button class="btn big" onclick={async () => { if (await api.pickRoot()) location.reload(); }}>{tx('pickRoot')}</button>
            </div>
        </div>
    {:else}
        <div class="body">
            <nav class="menu">
                {#each MENU as [id, label, desc]}
                    <button class="plankbtn" class:on={app.page === id} onclick={() => go(id)}
                        onmouseenter={() => { hoverBlip(); hoverDesc = tx(desc); }} onmouseleave={() => hoverDesc = ''}>
                        {tx(label)}{#if id === 'mods' && pending}<b class="dot">{pending}</b>{/if}
                    </button>
                {/each}
                {#if app.launcher}
                    <button class="plankbtn small" onclick={() => { selectBlip(); api.openLauncher(); }}
                        onmouseenter={() => { hoverBlip(); hoverDesc = tx('dLauncher'); }} onmouseleave={() => hoverDesc = ''}>{tx('mLauncher')}</button>
                {/if}
                <div class="desc paper">{hoverDesc || tx(MENU.find(m => m[0] === app.page)[2])}</div>
            </nav>
            <main class="page">
                {#if app.page === 'chars'}<Viewer mode="chars" />
                {:else if app.page === 'models'}<Viewer mode="models" />
                {:else}<MyMods />{/if}
            </main>
        </div>
    {/if}
</div>

<style>
    .pattern {
        position: fixed; inset: -50%; pointer-events: none; opacity: .28;
        background: var(--art-pattern, none) 0 0 / calc(var(--u) * 22) auto repeat;
        transform: rotate(-12deg); animation: drift 60s linear infinite;
    }
    .pattern.still { display: none; }
    @keyframes drift { from { background-position: 0 0; } to { background-position: calc(var(--u) * 22) calc(var(--u) * 39); } }
    .shell { position: fixed; inset: 0; display: flex; flex-direction: column; }

    .titlebar { flex: none; height: calc(var(--u) * 5.2); display: flex; align-items: center; gap: calc(var(--u) * .8);
        padding: calc(var(--u) * .5) calc(var(--u) * .8) 0; -webkit-app-region: drag; }
    .plank { height: 100%; padding: 0 calc(var(--u) * 2.6); display: grid; place-items: center;
        background: var(--art-title, var(--grad-btn)) center / 100% 100% no-repeat; }
    .plank span { font-family: var(--font); color: var(--wood-ink); font-size: calc(var(--t) * 1.7); letter-spacing: .04em; padding-top: 2%; white-space: nowrap; }
    .drag { flex: 1; }
    .lang, .wbtns { -webkit-app-region: no-drag; }
    .lang { font-family: var(--font); color: #fff; background: rgba(40, 60, 160, .35); border: 2px solid rgba(255, 255, 255, .7);
        border-radius: var(--r-sm); padding: calc(var(--u) * .3) calc(var(--u) * .9); cursor: pointer; font-size: calc(var(--t) * 1.2); }
    .wbtns { display: flex; gap: calc(var(--u) * .5); height: 82%; }
    .wb { position: relative; height: 100%; aspect-ratio: 1; padding: 0; border: 0; cursor: pointer; background: center / 100% 100% no-repeat; }
    .wb:hover { filter: brightness(1.12); }
    .wb:active { transform: translateY(1px); }
    .wb.min { background-image: var(--art-min, var(--grad-btn)); }
    .wb.close { background-image: var(--art-close, var(--grad-btn)); }
    /* maximise: the minimise plank's wood, its engraving covered, a square
     * cut in the launcher's engraved colour */
    .wb.max { background-image: var(--art-close, var(--grad-btn)); }
    .wb.max i { position: absolute; inset: 22%; border-radius: 12%;
        background: var(--art-plank, var(--grad-btn)) 30% 50% / 900% 300%; box-shadow: inset 0 0 2px rgba(90, 46, 14, .4); }
    .wb.max i::after { content: ''; position: absolute; inset: 22% 20%; border: calc(var(--u) * .45) solid var(--engrave);
        border-top-width: calc(var(--u) * .75); border-radius: 2px; }
    .wb.max.on i::after { inset: 32% 30% 18% 18%; box-shadow: calc(var(--u) * .5) calc(var(--u) * -.5) 0 calc(var(--u) * -.1) var(--engrave); }
    .wb:not(.max) i { display: none; }

    .body { flex: 1; min-height: 0; display: grid; grid-template-columns: calc(var(--u) * 21) minmax(0, 1fr); gap: calc(var(--u) * 1); padding: calc(var(--u) * 1); }
    .menu { display: flex; flex-direction: column; gap: calc(var(--u) * .8); min-height: 0; }
    .plankbtn {
        position: relative; height: calc(var(--u) * 5); font-family: var(--font); font-size: calc(var(--t) * 2); color: var(--wood-ink);
        background: var(--art-plank, var(--grad-btn)) center / 100% 100% no-repeat; border: 0; cursor: pointer;
        text-shadow: 0 1px 0 rgba(255, 240, 200, .9); letter-spacing: .03em;
    }
    .plankbtn.small { height: calc(var(--u) * 3.8); font-size: calc(var(--t) * 1.5); margin-top: calc(var(--u) * .6); }
    .plankbtn:hover { filter: brightness(1.1) drop-shadow(0 0 calc(var(--u) * .5) #fff); }
    .plankbtn.on { filter: brightness(1.12) saturate(1.3) drop-shadow(0 0 calc(var(--u) * .6) #fff8b0); transform: translateX(calc(var(--u) * .6)); }
    .dot { position: absolute; right: 8%; top: 18%; min-width: calc(var(--u) * 2); height: calc(var(--u) * 2); border-radius: 99px; background: var(--red);
        color: #fff; font-size: calc(var(--t) * 1.1); display: grid; place-items: center; text-shadow: none; padding: 0 4px; }
    .desc { margin-top: auto; padding: calc(var(--u) * 1); font-size: calc(var(--t) * 1.3); line-height: 1.6; color: var(--ink); min-height: calc(var(--u) * 12); }
    .page { min-width: 0; min-height: 0; display: flex; }
    .center { flex: 1; display: grid; place-items: center; }
    .msgbox { padding: calc(var(--u) * 2.4); max-width: calc(var(--u) * 70); text-align: center; color: var(--ink); }
</style>
