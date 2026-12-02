// Billboard screen drawing for the 3D renderer (canvas). Presentation only.
// Content rules mirror imap/imap-billboards.js exactly; the data itself always comes from that
// module (see billboard-adapter.js). With no data, these draw the SAME placeholders as the 2D map:
//   Presidential: "THE PRESIDENT" / "Awaiting official election results"
//   Community:    "COMMUNITY BILLBOARD" / "Your ad here soon"
// All text is drawn with fillText (never parsed as markup).

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const KIND_LABEL = { announcement: 'ANNOUNCEMENT', promotion: 'PROMOTION', event: 'COMMUNITY EVENT', employment: 'NOW HIRING' };

// Same word-wrap rule as imap-billboards.js `wrap` (used when the module's own export is absent).
export function wrap(text, perLine, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean), lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= perLine) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = w.length > perLine ? `${w.slice(0, perLine - 1)}…` : w;
    if (lines.length === maxLines) break;
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length >= perLine ? `${last.slice(0, perLine - 1)}…` : `${last}…`;
  }
  return lines.slice(0, maxLines);
}

function star(g, x, y, R, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r : R; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); }
// Fit text to a maximum width by shrinking the font (long names never overflow the screen).
function fitText(g, text, x, y, maxW, weight, size) {
  let s = size; g.font = `${weight} ${s}px ${FONT}`;
  while (s > 18 && g.measureText(text).width > maxW) { s -= 2; g.font = `${weight} ${s}px ${FONT}`; }
  g.fillText(text, x, y);
}

/** Presidential board. pres: null (loading) | { state: 'vacant' } | { state: 'holder', name } */
export function drawPresidentScreen(c, pres, wrapFn = wrap) {
  const g = c.getContext('2d'), W = c.width, H = c.height;
  g.save(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, '#0f1a33'); gr.addColorStop(1, '#1b2c52'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.fillStyle = '#c9a25c'; g.fillRect(0, H - 54, W, 6);
  for (let i = 0; i < 7; i++) { g.fillStyle = i % 2 ? '#e8e3d6' : '#9b1b24'; g.fillRect(i * (W / 7), H - 48, W / 7, 48); }
  g.fillStyle = '#e4c27a'; star(g, 120, H * 0.42, 70, 28);
  g.fillStyle = '#e4c27a'; g.font = `800 86px ${FONT}`; g.letterSpacing = '12px'; g.fillText('THE PRESIDENT', 230, H * 0.3); g.letterSpacing = '0px';
  g.fillStyle = '#ffffff';
  if (pres && pres.state === 'holder' && pres.name) {
    const lines = wrapFn(pres.name, 20, 2);
    lines.forEach((l, i) => fitText(g, l, 230, H * (lines.length > 1 ? 0.52 : 0.58) + i * 72, W - 270, 800, 72));
  } else {
    g.font = `800 64px ${FONT}`; g.fillText('Awaiting official election results', 230, H * 0.52);
    g.fillStyle = 'rgba(255,255,255,0.7)'; g.font = `500 34px ${FONT}`; g.fillText('Live from the Presidential Tower', 230, H * 0.66);
  }
  g.restore();
}

/** Community board. view: { ad: null | { kind, title, body, ... }, loading: bool, image: HTMLImageElement|null, night: bool } */
export function drawCommunityScreen(c, { ad = null, image = null, night = false } = {}, wrapFn = wrap) {
  const g = c.getContext('2d'), W = c.width, H = c.height;
  g.save(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#2b1a3c'); gr.addColorStop(1, '#4b2d6a'); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const accent = '#e7c27a';
  if (!ad) {
    // the existing placeholder (loading / empty / vacancy state)
    g.fillStyle = accent; g.fillRect(48, 52, 10, H - 104);
    g.fillStyle = '#ffe27a'; g.letterSpacing = '4px'; fitText(g, 'COMMUNITY BILLBOARD', 84, H * 0.5, W - 130, 900, 96); g.letterSpacing = '0px';
    g.fillStyle = '#e6dcff'; g.font = `600 52px ${FONT}`; g.fillText('Your ad here soon', 84, H * 0.74);
    g.restore(); return;
  }
  if (image && image.naturalWidth) {
    const s = Math.max(W / image.naturalWidth, H / image.naturalHeight), iw = image.naturalWidth * s, ih = image.naturalHeight * s;
    g.drawImage(image, (W - iw) / 2, (H - ih) / 2, iw, ih);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, H * 0.53, W, H * 0.47);
    g.fillStyle = '#ffe27a'; g.font = `800 34px ${FONT}`; g.letterSpacing = '6px'; g.fillText(KIND_LABEL[ad.kind] || '', 48, H * 0.64); g.letterSpacing = '0px';
    g.fillStyle = '#ffffff'; fitText(g, wrapFn(ad.title, 26, 1)[0] || '', 48, H * 0.79, W - 96, 900, 64);
    if (ad.body) { g.fillStyle = '#e6dcff'; fitText(g, wrapFn(ad.body, 30, 1)[0] || '', 48, H * 0.92, W - 96, 600, 34); }
  } else {
    g.fillStyle = accent; g.fillRect(48, 52, 10, H - 104);
    g.fillStyle = '#ffe27a'; g.font = `800 46px ${FONT}`; g.letterSpacing = '8px'; g.fillText(KIND_LABEL[ad.kind] || '', 84, H * 0.24); g.letterSpacing = '0px';
    const tl = wrapFn(ad.title, 20, 2);
    g.fillStyle = '#ffffff'; tl.forEach((l, i) => fitText(g, l, 84, H * (tl.length > 1 ? 0.45 : 0.52) + i * 84, W - 130, 900, 84));
    if (ad.body) { g.fillStyle = night ? '#d8e2ff' : '#e6dcff'; wrapFn(ad.body, 26, 2).forEach((l, i) => fitText(g, l, 84, H * 0.8 + i * 44, W - 130, 600, 38)); }
  }
  g.restore();
}
