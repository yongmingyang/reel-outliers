// Your own characters. Put image files in this folder, name them below, then
// reload the extension. Any slot left as '' keeps Pip, the built-in creature.
//
//   typical  hops along the EXP bar during a scan; waits and sleeps in the panel
//   notable  marks the Notable group in the list
//   viral    sits on every viral reel; marks the Viral group in the list
//
// GIF, PNG, WebP, APNG, SVG or JPEG. A transparent background and roughly
// square art (40 to 120 px) look best. Images in this folder are ignored by
// git, so they stay on this machine.
//
// A slot can be written three ways:
//
//   viral: 'boss.gif'
//       One image for every pose. An animated GIF, APNG or WebP plays as it
//       is. A still PNG, SVG or JPEG is moved for you: it breathes when idle,
//       hops along the bar, and dozes with a z. Add motion: false (in the
//       form below) to hold it still, or motion: true to move a GIF as well.
//
//   viral: { file: 'boss-strip.png', frames: 6, ms: 720 }
//       A sprite strip: equal frames side by side, played in ms milliseconds.
//
//   typical: { idle: 'stand.gif', hop: 'jump.gif', sleep: 'nap.png' }
//       A different image per pose. Each one can also be a strip, as above.
//       A missing pose uses idle. Only typical hops and sleeps; notable and
//       viral only ever idle.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});
  RO.skins = {
    typical: '',
    notable: '',
    viral: '',
    // Which way your art looks: 'left' or 'right'. The scout is turned to walk
    // forward and the viral one to look into its tile.
    faces: 'left',
  };
})();
