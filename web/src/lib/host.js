// Which address the game runs on during the move to numly.cc. e2e sets numlyHost and numlyNewOrigin
// to play either side on 127.0.0.1.
const host = globalThis.numlyHost ?? location.hostname;
export const onOldHost = host === 'numly.jkvapil.cz';
export const onNewHost = host === 'numly.cc';
export const NEW_ORIGIN = globalThis.numlyNewOrigin ?? 'https://numly.cc';
