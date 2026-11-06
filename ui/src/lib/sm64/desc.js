/* A model for the exporters (mk3/export.js): the MK3 fighter description
 * (assets.js fighterDesc) with each texture as a PNG beside it. */
import { fighterDesc } from '../mk3/assets.js';
import { toGlb, toFbx, toObj, encodePng } from '../mk3/export.js';

export async function pngOfPicture(pic) {
    return encodePng(pic.width, pic.height, pic.rgba);
}

/* clips: 'all', [clip indices] or [] */
export async function exportModel(f, format, clips) {
    const desc = fighterDesc(f, { rest: 'bind', clips, frame: null });
    const pics = {};
    for (const m of desc.materials) {
        const pic = f.pictures[m.stem];
        if (pic) pics[m.texture] = await pngOfPicture(pic);
        else m.texture = '';
    }
    if (format === 'glb') return toGlb(desc, pics);
    const out = format === 'fbx' ? toFbx(desc) : toObj(desc);
    return Object.assign(out, pics);
}

/* the model as a GLB file for REPLACE MODEL's window (EDIT MODEL): its
 * bones under the roles' names, so it comes back fitted bone for bone */
export async function asImportFile(f) {
    const files = await exportModel(f, 'glb', []);
    const name = Object.keys(files)[0];
    return { name, bytes: files[name], beside: {} };
}
