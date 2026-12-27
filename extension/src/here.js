// Tells LVDVS that the extension is there, so it can hide its install button.
document.documentElement.dataset.extension = (globalThis.browser ?? globalThis.chrome).runtime.getManifest().version;
