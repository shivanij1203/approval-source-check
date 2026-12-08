/* Scene 1's timeline items, a drawing of PR #106's timeline in this page's own style, painted onto canvases for textures.
   Everything is in whole CSS pixels at width W, so the scene can sit on the pixel grid and the text stays crisp.
   The text comes from PR #106's data. */

const FONT = '"Instrument Sans", system-ui, sans-serif';
const C = { ink: "#011c3a", soft: "#47495b", muted: "#616579", line: "#e9eef3", fill: "#f6f8fa", red: "#b4401f" };
const BADGE_X = 16, TEXT_X = 52, GAP = 14;
/* The workflow-run card sits right of the rail; its connectors run down at CONN_X, between the rail and the text. */
const RUN_X = 26, CONN_X = 38;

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

/* Each item: where it sits (x, y, w, h), when it appears, and how to paint itself. node is the step in the page's
   list an item stands for; rows give a step its own part of an item. All positions are whole pixels. */
export function layoutItems(measure, d, W) {
  const items = [];
  let y = 0;
  const add = (item) => {
    const it = { x: 0, ...item, h: Math.round(item.h), y };
    items.push(it); y += it.h + GAP; return it;
  };
  const lines = (s, width, size, weight) => { measure.font = font(size, weight); return wrap(measure, s, width); };
  const rowText = (s) => lines(s, W - TEXT_X, 14, 600);
  const card = (ctx, x, w, h) => { rounded(ctx, x + 0.5, 0.5, w - 1, h - 1, 12); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.stroke(); };

  // What the change is.
  const title = lines(d.title, W - 32, 17, 600);
  const where = lines(`PR #${d.number} in ${d.repo}`, W - 32, 13, 400);
  add({ key: "head", w: W, h: 16 + where.length * 13 * 1.4 + 6 + title.length * 17 * 1.35 + 16, paint(ctx, it) {
    card(ctx, 0, it.w, it.h);
    const yy = text(ctx, where, 16, 16, 13, 400, C.muted);
    text(ctx, title, 16, yy + 6, 17, 600, C.ink, 1.35);
  } });

  // What happened before the label, in short.
  const openedLines = lines(`The author opened it at ${d.opened} UTC.`, W - TEXT_X, 13, 400);
  const before = lines(`Then ${d.comments} comments and ${d.reviews} reviews from an automated account.`, W - TEXT_X, 13, 400);
  add({ key: "opened", badgeY: 11, w: W, h: Math.max(32, 2 + (openedLines.length + before.length) * 13 * 1.4 + 4), paint(ctx) {
    badge(ctx, 11, "author");
    const yy = text(ctx, openedLines, TEXT_X, 2, 13, 400, C.soft);
    text(ctx, before, TEXT_X, yy, 13, 400, C.muted);
  } });

  // The author's label.
  const labelLines = rowText(`The author added the ${d.label} label`);
  add({ key: "label", node: 0, badgeY: 11, w: W, h: labelLines.length * 14 * 1.4 + 4 + 13 * 1.4 + 4, paint(ctx) {
    badge(ctx, 11, "author");
    const yy = text(ctx, labelLines, TEXT_X, 2, 14, 600, C.ink);
    text(ctx, [`${d.labelAt} UTC`], TEXT_X, yy + 4, 13, 400, C.muted);
  } });

  // The workflow run, indented right of the rail, because the pull request page does not show it.
  const runW = W - RUN_X;
  const runA = lines("Workflow run, started by the author\u2019s label", runW - 32, 14, 600);
  const runB = lines("Approve step signs in with a stored token of a second account", runW - 32, 14, 600);
  const caption = lines("Not on the pull request page", runW - 32, 13, 400);
  const capH = Math.round(caption.length * 13 * 1.4), rowA = Math.round(Math.max(24, runA.length * 14 * 1.4)), rowB = Math.round(Math.max(24, runB.length * 14 * 1.4));
  const run = add({ key: "run", x: RUN_X, w: runW, h: 14 + capH + 10 + rowA + 12 + rowB + 14, paint(ctx, it) {
    rounded(ctx, 0.5, 0.5, it.w - 1, it.h - 1, 12); ctx.fillStyle = C.fill; ctx.fill();
    ctx.setLineDash([5, 4]); ctx.strokeStyle = "#a9b3c2"; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
    let yy = text(ctx, caption, 16, 14, 13, 400, C.muted) + 10;
    text(ctx, runA, 16, yy, 14, 600, C.ink);
    yy += rowA + 12;
    text(ctx, runB, 16, yy, 14, 600, C.ink);
  } });
  run.rows = [{ node: 1, y: 14 + capH + 4, h: rowA + 12 }, { node: 2, y: 14 + capH + 10 + rowA + 6, h: rowB + 14 }];

  // The approval.
  const apHead = lines("Another account approved it", W - TEXT_X - 28, 14, 600);
  const apBody = lines(`${d.approvedAfter} seconds after the label.`, W - TEXT_X - 28, 14, 400);
  add({ key: "approval", node: 3, badgeY: 21, w: W, h: 12 + apHead.length * 14 * 1.4 + 2 + 13 * 1.4 + 8 + apBody.length * 14 * 1.4 + 12, paint(ctx, it) {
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
  add({ key: "merged", badgeY: 13, w: W, h: oneLine ? 28 : 46, paint(ctx) {
    badge(ctx, 13, "other");
    text(ctx, [mergedText], TEXT_X, 4, 14, 600, C.ink);
    if (oneLine) text(ctx, [mergedAt], TEXT_X + mw + 10, 5, 13, 400, C.muted);
    else text(ctx, [mergedAt], TEXT_X, 25, 13, 400, C.muted);
  } });

  /* The last card, a plain table. Row 1 is what the standard check records, row 2 what the evidence shows, and a
     line below says what that makes it. Rows 2 and the line are their own items so each can come in on its own. */
  measure.font = font(14, 600);
  const callW = Math.ceil(Math.max(measure.measureText("Pass").width, measure.measureText("Exception").width));
  const rowLines = (s) => lines(s, W - 32 - callW - 16, 14, 400);
  const r1 = rowLines("Standard check, approver is not the author");
  const r2 = rowLines("What the evidence shows, the author\u2019s label set off the approval");
  const verdict = lines("Recorded as Pass. The evidence supports Exception. That\u2019s a false\u00a0pass.", W - 32, 14, 600);
  const rowH = (ls) => Math.round(13 + ls.length * 14 * 1.4 + 13);
  const h1 = rowH(r1), h2 = rowH(r2), h3 = Math.round(2 + verdict.length * 14 * 1.4 + 16);
  const row = (ctx, ls, call, color) => {
    text(ctx, ls, 16, 13, 14, 400, C.soft);
    ctx.font = font(14, 600); ctx.fillStyle = color; ctx.textAlign = "right"; ctx.textBaseline = "top";
    ctx.fillText(call, W - 16, 13); ctx.textAlign = "left";
  };
  const checks = add({ key: "checks", node: 4, w: W, h: h1 + h2 + h3, paint(ctx, it) {
    card(ctx, 0, it.w, it.h);
    row(ctx, r1, "Pass", C.ink);
  } });
  items.push({ key: "row2", x: 0, y: checks.y + h1, w: W, h: h2, layer: 1, paint(ctx) {
    ctx.fillStyle = C.line; ctx.fillRect(1, 0, W - 2, 1);
    row(ctx, r2, "Exception", C.red);
  } });
  items.push({ key: "verdict", x: 0, y: checks.y + h1 + h2, w: W, h: h3, layer: 1, paint(ctx) {
    text(ctx, verdict, 16, 2, 14, 600, C.red);
  } });

  /* The connectors, as right-angle paths in the same pixels: out of the label's dot and down into the run card's
     top, then out of its bottom and back into the approval's dot. The rail runs straight through every dot. */
  const dot = (key) => { const it = items.find((i) => i.key === key); return [BADGE_X, it.y + it.badgeY]; };
  const [, labelY] = dot("label"), [, approvalY] = dot("approval");
  const paths = {
    rail: [dot("opened"), dot("label"), dot("approval"), dot("merged")],
    wireIn: [[BADGE_X, labelY], [CONN_X, labelY], [CONN_X, run.y]],
    wireOut: [[CONN_X, run.y + run.h], [CONN_X, approvalY], [BADGE_X, approvalY]],
  };
  return { items, paths, height: y - GAP, width: W };
}

/* Paint one item into a canvas at ratio r (device pixels per CSS pixel). */
export function paintItem(item, r) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(item.w * r); canvas.height = Math.round(item.h * r);
  const ctx = canvas.getContext("2d");
  ctx.scale(r, r);
  item.paint(ctx, item);
  return canvas;
}
