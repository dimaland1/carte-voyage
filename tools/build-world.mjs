// Génère le fond de carte local à partir de Natural Earth 1:50m (domaine public).
//  - vendor/world-base.js           : polygones des pays en coordonnées internes CRS.Simple
//                                     (lat = 90 + latitude, lng = longitude + 180), dessinés
//                                     par Leaflet en vectoriel natif → net à tous les zooms.
//  - vendor/world-labels-{light,dark}.svg : étiquettes de pays (projection équirectangulaire,
//                                     1° = 10 unités SVG), superposées uniquement à petite échelle.
// Usage : node tools/build-world.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const src = JSON.parse(fs.readFileSync(path.join(here, "countries50m.geojson"), "utf8"));

const S = 10;                       // unités SVG par degré (étiquettes)
const W = 360 * S, H = 180 * S;
const r3 = n => Math.round(n * 1000) / 1000;
const r2 = n => Math.round(n * 100) / 100;
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ---------- Polygones (coordonnées internes Leaflet CRS.Simple) ---------- */
function convertRing(ring) {
  const out = [];
  let px = null, py = null;
  for (const [lon, lat] of ring) {
    const x = r3(lon + 180), y = r3(90 + lat);
    if (x === px && y === py) continue;
    out.push([y, x]);
    px = x; py = y;
  }
  return out;
}

function convertGeom(g) {
  if (!g) return [];
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  const out = [];
  for (const poly of polys) {
    const rings = [];
    for (const rg of poly) {
      const c = convertRing(rg);
      if (c.length >= 4) rings.push(c);
    }
    if (rings.length) out.push(rings);   // [anneau extérieur, trous...]
  }
  return out;                            // multi-polygone = [polygone, polygone, ...]
}

const base = src.features.map(f => ({
  n: f.properties.NAME_FR || f.properties.NAME_EN || f.properties.NAME,
  g: convertGeom(f.geometry),
})).filter(f => f.g.length);

const baseOut = path.join(root, "vendor", "world-base.js");
fs.writeFileSync(baseOut, "/* Natural Earth 1:50m (domaine public) — polygones [lat=90+lat, lng=lon+180] */\nwindow.WORLD_BASE=" + JSON.stringify(base) + ";\n", "utf8");
let pts = 0; base.forEach(f => f.g.forEach(p => p.forEach(rg => { pts += rg.length; })));
console.log(`✓ vendor/world-base.js — ${(fs.statSync(baseOut).size / 1024 / 1024).toFixed(2)} Mo, ${base.length} pays, ${pts} points`);

/* ---------- Étiquettes (SVG transparent) ---------- */
const labels = [];
const MAX_RANK = 3;                 // 1 = pays majeurs, 3 = pays moyens (Natural Earth LABELRANK)
const LABEL_SIZE = { 1: 25, 2: 25, 3: 21 };
const projSvg = ([lon, lat]) => [(lon + 180) * S, (90 - lat) * S];

for (const f of src.features) {
  const p = f.properties;
  const rank = Number(p.LABELRANK);
  if (rank >= 1 && rank <= MAX_RANK && p.LABEL_X != null && p.LABEL_Y != null) {
    const name = p.NAME_FR || p.NAME_EN || p.NAME;
    if (name && name !== "Antarctique") {
      const [x, y] = projSvg([p.LABEL_X, p.LABEL_Y]);
      labels.push({ x: r2(x), y: r2(y), name: name.toUpperCase(), size: LABEL_SIZE[rank] || 20 });
    }
  }
}

const LABEL_THEMES = {
  light: { label: "#9b8f78", halo: "#f7f3e8" },
  dark:  { label: "#7e97ae", halo: "#243546" },
};

function labelsSvg(t) {
  const els = labels.map(l =>
    `<text x="${l.x}" y="${l.y}" font-size="${l.size}" text-anchor="middle" dominant-baseline="central" stroke="${t.halo}" stroke-width="${r2(l.size * 0.16)}" stroke-linejoin="round" paint-order="stroke" fill="${t.label}">${esc(l.name)}</text>`
  ).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <g font-family="'Segoe UI', 'Helvetica Neue', Arial, sans-serif" font-weight="600" letter-spacing="1.3">
${els}
  </g>
</svg>
`;
}

for (const [theme, t] of Object.entries(LABEL_THEMES)) {
  const out = path.join(root, "vendor", `world-labels-${theme}.svg`);
  fs.writeFileSync(out, labelsSvg(t), "utf8");
  console.log(`✓ vendor/world-labels-${theme}.svg — ${(fs.statSync(out).size / 1024).toFixed(0)} Ko`);
}

/* Anciens fonds image (remplacés par les polygones vectoriels) */
for (const old of ["world-light.svg", "world-dark.svg"]) {
  fs.rmSync(path.join(root, "vendor", old), { force: true });
}
console.log(`étiquettes : ${labels.length}`);
