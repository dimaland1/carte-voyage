// Extraction unique des données (REGIONS + PLACES) depuis l'ancien index.html vers data.js.
// Usage : node tools/extract-data.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(root, "index.html"), "utf8");
const a = src.indexOf("const REGIONS = {");
const b = src.indexOf("APPLICATION");
if (a < 0 || b < 0) throw new Error("Marqueurs introuvables");
const end = src.lastIndexOf("/* ====", b);
const data = src.slice(a, end).trimEnd();

const header = `/* =====================================================================
   DONNÉES DU CARNET — régions et lieux
   Pour ajouter un lieu à la main, ajouter une ligne dans PLACES :
   { region: "eu", name: "Rome", sub: "Italie", lat: 41.9028, lng: 12.4964 },
   (« sub » commence par le pays, suivi éventuellement de « · détail ».)
   ===================================================================== */
`;
fs.writeFileSync(path.join(root, "data.js"), header + data + "\n", "utf8");
console.log(`✓ data.js — ${data.split("\n").length} lignes`);
