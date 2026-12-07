/* Scene 1's timeline items, a drawing of PR #106's timeline in this page's own style, painted onto canvases for textures.
   Everything is in CSS pixels at width W. The text comes from PR #106's data and the step list in the page. */

const FONT = '"Instrument Sans", system-ui, sans-serif';
const C = { ink: "#011c3a", soft: "#47495b", muted: "#616579", line: "#e9eef3", fill: "#f6f8fa", red: "#b4401f" };
const BADGE_X = 16, TEXT_X = 44, GAP = 14;
export const RUN_Z = -70, RUN_INSET = 58;

const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;

function wrap(ctx, text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/* A dot on the rail for each event, by role: filled for the author's own actions, an open ring for another
   account's, a small grey dot for automated activity. */
function badge(ctx, y, kind) {
  ctx.beginPath(); ctx.arc(BADGE_X, y, kind === "bot" ? 4 : 7, 0, Math.PI * 2);
  if (kind === "author") { ctx.fillStyle = C.ink; ctx.fill(); }
  else if (kind === "other") { ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke(); }
  else { ctx.fillStyle = "#a9b3c2"; ctx.fill(); }
}

/* Lines of text at (x, y), returning the y below them. */
function text(ctx, lines, x, y, size, weight, color, lead = 1.4) {
  ctx.font = font(size, weight); ctx.fillStyle = color; ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * size * lead));
  return y + lines.length * size * lead;
}

/* Each item: where it sits (x, y, w, h, z), when it appears (at, on the scene's clock), and how to paint itself.
   node is the step in the page's list an item stands for; rows give a step its own part of an item. */
export function layoutItems(measure, d, stamp, W) {
  const items = [];
  let y = 0;
  const add = (item) => { items.push({ x: 0, z: 0, ...item, y }); y += item.h + GAP; return items[items.length - 1]; };
  const lines = (s, width, size, weight) => { measure.font = font(size, weight); return wrap(measure, s, width); };
  const rowText = (s) => lines(s, W - TEXT_X, 14, 600);

  /* A card in this page's style: white, a 1px edge, no header strip. */
  const card = (ctx, x, w, h) => { rounded(ctx, x + 0.5, 0.5, w - 1, h - 1, 12); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke(); };

  // What the change is.
  const title = lines(d.title, W - 32, 17, 600);
  add({ key: "head", at: -1, w: W, h: 16 + 13 * 1.4 + 6 + title.length * 17 * 1.35 + 16, paint(ctx, it) {
    card(ctx, 0, it.w, it.h);
    const yy = text(ctx, [`PR #${d.number} in ${d.repo}`], 16, 16, 13, 400, C.muted);
    text(ctx, title, 16, yy + 6, 17, 600, C.ink, 1.35);
  } });

  // What happened before the label, in short.
  const before = lines(`Then ${d.comments} comments and ${d.reviews} reviews from an automated account.`, W - TEXT_X, 13, 400);
  add({ key: "opened", at: -1, badgeY: 11, w: W, h: Math.max(32, 2 + (1 + before.length) * 13 * 1.4 + 4), paint(ctx) {
    badge(ctx, 11, "author");
    const yy = text(ctx, [`The author opened it at ${d.opened} UTC.`], TEXT_X, 2, 13, 400, C.soft);
    text(ctx, before, TEXT_X, yy, 13, 400, C.muted);
  } });

  // The author's label.
  const labelLines = rowText(`The author added the ${d.label} label`);
  add({ key: "label", node: 0, at: 0, badgeY: 11, w: W, h: labelLines.length * 14 * 1.4 + 4 + 13 * 1.4 + 4, paint(ctx) {
    badge(ctx, 11, "author");
    const yy = text(ctx, labelLines, TEXT_X, 2, 14, 600, C.ink);
    text(ctx, [`${d.labelAt} UTC`], TEXT_X, yy + 4, 13, 400, C.muted);
  } });

  // The workflow run, on a layer behind the page, because the pull request page does not show it.
  const runW = W - RUN_INSET + 16;
  const runA = lines("Workflow run, started by the author\u2019s label", runW - 32, 14, 600);
  const runB = lines("Approve step signs in with a stored token of a second account", runW - 32, 14, 600);
  const capH = 13 * 1.4, rowA = Math.max(24, runA.length * 14 * 1.4), rowB = Math.max(24, runB.length * 14 * 1.4);
  const run = add({ key: "run", at: "gap", x: RUN_INSET, z: RUN_Z, w: runW, h: 14 + capH + 10 + rowA + 12 + rowB + 14, paint(ctx, it) {
    rounded(ctx, 0.5, 0.5, it.w - 1, it.h - 1, 12); ctx.fillStyle = C.fill; ctx.fill();
    ctx.setLineDash([5, 4]); ctx.strokeStyle = "#a9b3c2"; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    let yy = text(ctx, ["Not on the pull request page"], 16, 14, 13, 400, C.muted) + 10;
    text(ctx, runA, 16, yy, 14, 600, C.ink);
    yy += rowA + 12;
    text(ctx, runB, 16, yy, 14, 600, C.ink);
  } });
  run.rows = [{ node: 1, y: 14 + capH + 4, h: rowA + 12 }, { node: 2, y: 14 + capH + 10 + rowA + 6, h: rowB + 14 }];

  // The approval.
  const apHead = lines("Another account approved it", W - TEXT_X - 28, 14, 600);
  const apBody = lines(`${d.approvedAfter} seconds after the label.`, W - TEXT_X - 28, 14, 400);
  const apH = 12 + apHead.length * 14 * 1.4 + 2 + 13 * 1.4 + 8 + apBody.length * 14 * 1.4 + 12;
  add({ key: "approval", node: 3, at: d.approvedAfter, badgeY: 21, w: W, h: apH, paint(ctx, it) {
    badge(ctx, 21, "other");
    card(ctx, TEXT_X, it.w - TEXT_X, it.h);
    let yy = text(ctx, apHead, TEXT_X + 14, 12, 14, 600, C.ink);
    yy = text(ctx, [`${d.approvedAt} UTC`], TEXT_X + 14, yy + 2, 13, 400, C.muted);
    text(ctx, apBody, TEXT_X + 14, yy + 8, 14, 400, C.soft);
  } });

  // The merge.
  const mergedText = "Another account merged it", mergedAt = `${d.mergedAt} UTC`;
  measure.font = font(14, 600); const mw = measure.measureText(mergedText).width;
  measure.font = font(13); const oneLine = TEXT_X + mw + 10 + measure.measureText(mergedAt).width <= W;
  add({ key: "merged", at: d.mergedAfter, badgeY: 13, w: W, h: oneLine ? 28 : 46, paint(ctx) {
    badge(ctx, 13, "other");
    text(ctx, [mergedText], TEXT_X, 4, 14, 600, C.ink);
    if (oneLine) text(ctx, [mergedAt], TEXT_X + mw + 10, 5, 13, 400, C.muted);
    else text(ctx, [mergedAt], TEXT_X, 25, 13, 400, C.muted);
  } });

  // The standard check and its result. The false-pass stamp is its own item so it can land on it.
  const ckRow = lines("Approved by someone other than the author", W - 32 - 60, 14, 400);
  const checks = add({ key: "checks", node: 4, at: d.mergedAfter + 1.2, w: W, h: 14 + 14 * 1.4 + 12 + 1 + 12 + ckRow.length * 14 * 1.4 + 14, paint(ctx, it) {
    card(ctx, 0, it.w, it.h);
    let yy = text(ctx, ["Standard check"], 16, 14, 14, 600, C.ink) + 12;
    ctx.beginPath(); ctx.moveTo(0, yy + 0.5); ctx.lineTo(it.w, yy + 0.5); ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke();
    yy += 13;
    text(ctx, ckRow, 16, yy, 14, 400, C.soft);
    ctx.font = font(14, 600); ctx.fillStyle = C.ink; ctx.textAlign = "right"; ctx.fillText("Pass", it.w - 16, yy); ctx.textAlign = "left";
  } });
  const stampText = stamp;
  measure.font = font(15, 700);
  const sw = measure.measureText(stampText).width + 28, sh = 34;
  items.push({ key: "stamp", at: d.mergedAfter + 2, x: W - sw - 12, y: checks.y - sh / 2, z: 6, w: sw, h: sh, paint(ctx) {
    rounded(ctx, 1, 1, sw - 2, sh - 2, 8); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = font(15, 700); ctx.fillStyle = C.red; ctx.textBaseline = "middle"; ctx.fillText(stampText, 14, sh / 2 + 0.5);
  } });

  return { items, height: y - GAP, width: W + 16 };
}

/* Paint one item into a canvas at ratio r (device pixels per CSS pixel). */
export function paintItem(item, r) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(item.w * r); canvas.height = Math.ceil(item.h * r);
  const ctx = canvas.getContext("2d");
  ctx.scale(r, r);
  item.paint(ctx, item);
  return canvas;
}

export const BADGE = { x: BADGE_X };
