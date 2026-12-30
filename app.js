/* =====================================================================
   CARNET DE VOYAGE — application (100 % local, aucune dépendance réseau)
   Données : data.js (REGIONS, PLACES) + vendor/world-base.js (Natural Earth)
   Persistance : localStorage (« carnet-voyage-v1 ») + export/import JSON
   ===================================================================== */
(function () {
"use strict";

/* ---------- Utilitaires ---------- */
const norm = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const esc  = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ = id => document.getElementById(id);
const keyOf = p => p.id || p.name;

const STATUS = {
  dream:   { label: "Rêve" },
  planned: { label: "Prévu" },
  visited: { label: "Visité" },
};
const STATUS_KEYS = ["dream", "planned", "visited"];

/* Pays : premier mot de « sub » (« France · Dolancourt » → « France »),
   puis correspondance avec les noms Natural Earth utilisés par le fond de carte. */
const COUNTRY_ALIAS = {
  "Écosse": "Royaume-Uni", "Angleterre": "Royaume-Uni", "Pays de Galles": "Royaume-Uni", "Irlande du Nord": "Royaume-Uni",
  "Chine": "République populaire de Chine", "Vietnam": "Viêt Nam",
  "États-Unis d'Amérique": "États-Unis", "République tchèque": "Tchéquie", "Corée": "Corée du Sud",
};
const BASE_NAMES = new Set(WORLD_BASE.map(f => f.n));
function countryOf(p) {
  const raw = String(p.sub || "").split("·")[0].trim();
  const name = COUNTRY_ALIAS[raw] || raw;
  return BASE_NAMES.has(name) ? name : null;
}
function haversine(a, b) {
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const uid = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function fmtDay(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return "";
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

/* ---------- Stockage local ---------- */
const STORAGE_KEY = "carnet-voyage-v1";
const DEFAULT_META = { status: "dream", note: "", photo: "", visitedAt: "" };

function emptyStore() { return { v: 1, style: "light", places: {}, custom: [], trips: [] }; }
function sanitizeStore(raw) {
  const s = emptyStore();
  if (!raw || typeof raw !== "object") return s;
  if (raw.style === "dark" || raw.style === "light") s.style = raw.style;
  if (raw.places && typeof raw.places === "object") {
    for (const [k, m] of Object.entries(raw.places)) {
      if (!m || typeof m !== "object") continue;
      s.places[k] = {
        status: STATUS_KEYS.includes(m.status) ? m.status : "dream",
        note: typeof m.note === "string" ? m.note.slice(0, 4000) : "",
        photo: typeof m.photo === "string" && m.photo.startsWith("data:image/") ? m.photo : "",
        visitedAt: typeof m.visitedAt === "string" ? m.visitedAt.slice(0, 10) : "",
      };
    }
  }
  if (Array.isArray(raw.custom)) {
    for (const c of raw.custom) {
      if (!c || typeof c.name !== "string" || !REGIONS[c.region]) continue;
      const lat = Number(c.lat), lng = Number(c.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
      s.custom.push({
        id: typeof c.id === "string" ? c.id : uid("c:"),
        region: c.region, name: c.name.slice(0, 60), sub: String(c.sub || "").slice(0, 60), lat, lng,
      });
    }
  }
  if (Array.isArray(raw.trips)) {
    for (const t of raw.trips) {
      if (!t || typeof t.name !== "string") continue;
      s.trips.push({
        id: typeof t.id === "string" ? t.id : uid("t:"),
        name: t.name.slice(0, 80),
        start: typeof t.start === "string" ? t.start.slice(0, 10) : "",
        end: typeof t.end === "string" ? t.end.slice(0, 10) : "",
        note: typeof t.note === "string" ? t.note.slice(0, 4000) : "",
        steps: Array.isArray(t.steps) ? t.steps.filter(k => typeof k === "string") : [],
      });
    }
  }
  return s;
}
function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return sanitizeStore(JSON.parse(raw));
  } catch (e) { /* stockage indisponible ou corrompu : on repart d'un carnet vide */ }
  return emptyStore();
}
let store = loadStore();
let saveTimer = 0;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); }
    catch (e) { toast("Stockage local plein : exportez vos données (menu ⋯) puis retirez une photo."); }
  }, 120);
}

/* Lieux ajoutés par l'utilisateur : fusionnés avec ceux de data.js */
store.custom.forEach(c => {
  PLACES.push({ id: c.id, custom: true, region: c.region, name: c.name, sub: c.sub, lat: c.lat, lng: c.lng });
});
const placeByKey = new Map();
function indexPlaces() { placeByKey.clear(); PLACES.forEach(p => placeByKey.set(keyOf(p), p)); }

function metaOf(p) { const m = store.places[keyOf(p)]; return m ? Object.assign({}, DEFAULT_META, m) : DEFAULT_META; }
function statusOf(p) { return metaOf(p).status; }

/* ---------- État de l'interface ---------- */
const state = {
  active: new Set(Object.keys(REGIONS)),
  query: "",
  statusFilter: null,             // null | "dream" | "planned" | "visited"
  style: store.style === "dark" ? "dark" : "light",
  tab: "places",
  activeTrip: null,
};

/* ---------- Carte (fond vectoriel local, projection équirectangulaire) ----------
   Le monde occupe le rectangle [[180, 0], [0, 360]] en CRS.Simple :
   x = longitude + 180 (0→360), et en CRS.Simple l'axe "lat" croît vers le haut,
   donc lat_interne = 90 + latitude (0 au pôle Sud → 180 au pôle Nord).          */
const toLL = p => [90 + p.lat, p.lng + 180];
const WORLD = [[180, 0], [0, 360]];

const map = L.map("map", {
  crs: L.CRS.Simple,
  zoomControl: false,
  minZoom: 0.5,
  maxZoom: 10,
  zoomSnap: 0.25,
  zoomDelta: 0.5,
  wheelPxPerZoomLevel: 110,
});
map.attributionControl.setPrefix(false);
map.attributionControl.addAttribution("Fond de carte : Natural Earth (domaine public)");

/* Calques : quadrillage (140) < terres vectorielles (150) < étiquettes (350) < itinéraire (400) < marqueurs (600). */
map.createPane("graticule"); map.getPane("graticule").style.zIndex = 140;
map.createPane("base");      map.getPane("base").style.zIndex = 150;
map.createPane("labels");    map.getPane("labels").style.zIndex = 350;

/* --- Terres : polygones Leaflet natifs (Natural Earth 1:50m via vendor/world-base.js).
       Vectoriel → net à tous les zooms (jusqu'au niveau « parc »).
       Les pays se colorent selon l'avancement : visité / prévu / rêvé. --- */
const BASE_THEMES = {
  light: {
    land: "#f7f3e8", border: "#c9bea8", grat: "#ffffff", gratOpacity: 0.55, eqOpacity: 0.85,
    visited: { fill: "#b7e1c1", border: "#6ba983" },
    planned: { fill: "#f8dfa2", border: "#d2a54b" },
    dream:   { fill: "#e6dbf5", border: "#a892c9" },
    route: "#0284c7",
  },
  dark: {
    land: "#243546", border: "#40586e", grat: "#ffffff", gratOpacity: 0.07, eqOpacity: 0.15,
    visited: { fill: "#1d5a46", border: "#3f9b7b" },
    planned: { fill: "#5d4a1d", border: "#b28c3c" },
    dream:   { fill: "#3a3157", border: "#6f62a0" },
    route: "#38bdf8",
  },
};

let countryStats = new Map();      // nom Natural Earth → { total, visited, planned, dream, keys }
function computeCountries() {
  const m = new Map();
  PLACES.forEach(p => {
    const c = countryOf(p);
    if (!c) return;
    let e = m.get(c);
    if (!e) { e = { total: 0, visited: 0, planned: 0, dream: 0, keys: [] }; m.set(c, e); }
    e.total++; e[statusOf(p)]++; e.keys.push(keyOf(p));
  });
  return m;
}
function countryStatus(name) {
  const e = countryStats.get(name);
  if (!e) return null;
  if (e.visited) return "visited";
  if (e.planned) return "planned";
  return "dream";
}

const baseRenderer = L.svg({ pane: "base", padding: 0.5 });
const landLayers = WORLD_BASE.map((f, idx) => {
  const layer = L.polygon(f.g, {
    renderer: baseRenderer, pane: "base", interactive: true,
    fillRule: "evenodd", smoothFactor: 1.2, lineJoin: "round",
    weight: 1, fillOpacity: 1,
    fillColor: BASE_THEMES.light.land, color: BASE_THEMES.light.border,
  });
  layer.bindTooltip(() => countryTip(WORLD_BASE[idx].n), { sticky: true, className: "tt", direction: "auto", opacity: 1 });
  return layer.addTo(map);
});
function countryTip(name) {
  const e = countryStats.get(name);
  if (!e) return esc(name);
  const parts = [];
  if (e.visited) parts.push(`${e.visited} visité${e.visited > 1 ? "s" : ""}`);
  if (e.planned) parts.push(`${e.planned} prévu${e.planned > 1 ? "s" : ""}`);
  const dreams = e.total - e.visited - e.planned;
  if (dreams) parts.push(`${dreams} rêve${dreams > 1 ? "s" : ""}`);
  return `<b>${esc(name)}</b> · ${parts.join(", ")}`;
}

/* --- Quadrillage : méridiens et parallèles tous les 30° --- */
const gratRenderer = L.svg({ pane: "graticule", padding: 0.5 });
const gratOpts = { renderer: gratRenderer, pane: "graticule", interactive: false, weight: 1 };
const gratLayers = [];
for (let lon = -150; lon <= 150; lon += 30) gratLayers.push(L.polyline([[0, lon + 180], [180, lon + 180]], gratOpts).addTo(map));
for (let lat = -60; lat <= 60; lat += 30) if (lat !== 0) gratLayers.push(L.polyline([[90 + lat, 0], [90 + lat, 360]], gratOpts).addTo(map));
const equator = L.polyline([[90, 0], [90, 360]], Object.assign({}, gratOpts, { weight: 1.4 })).addTo(map);

let routeLine = null;

function paintBase(theme) {
  const c = BASE_THEMES[theme];
  landLayers.forEach((l, i) => {
    const st = countryStatus(WORLD_BASE[i].n);
    if (st) l.setStyle({ fillColor: c[st].fill, color: c[st].border });
    else l.setStyle({ fillColor: c.land, color: c.border });
  });
  gratLayers.forEach(l => l.setStyle({ color: c.grat, opacity: c.gratOpacity }));
  equator.setStyle({ color: c.grat, opacity: c.eqOpacity });
  if (routeLine) routeLine.setStyle({ color: c.route });
}

/* --- Étiquettes de pays : SVG transparent, affiché uniquement à l'échelle monde / continent --- */
const ov = (url, pane) => L.imageOverlay(url, WORLD, { pane, interactive: false, alt: "" });
const labelsLight = ov("vendor/world-labels-light.svg", "labels");
const labelsDark  = ov("vendor/world-labels-dark.svg", "labels");
const LABELS_MAX_ZOOM = 3.25;

function syncLabels() {
  const visible = map.getZoom() <= LABELS_MAX_ZOOM;
  const cur   = state.style === "dark" ? labelsDark : labelsLight;
  const other = state.style === "dark" ? labelsLight : labelsDark;
  if (map.hasLayer(other)) map.removeLayer(other);
  if (visible && !map.hasLayer(cur)) cur.addTo(map);
  else if (!visible && map.hasLayer(cur)) map.removeLayer(cur);
}
map.on("zoomend", syncLabels);

L.control.zoom({ position: "bottomright" }).addTo(map);

/* ---------- Marqueurs ---------- */
const markers = new Map();

function statusLabel(st) { return st === "visited" ? " · visité" : st === "planned" ? " · prévu" : ""; }

function makeMarker(p) {
  const key = keyOf(p), r = REGIONS[p.region], park = p.region === "pk";
  const size = park ? 21 : 18, half = size / 2;
  const st = statusOf(p);
  const icon = L.divIcon({
    className: `pin st-${st}${park ? " park" : ""}`,
    html: `<span class="dot" style="--c:${r.color}">${park ? "<b>★</b>" : ""}</span>`,
    iconSize: [size, size],
    iconAnchor: [half, half],
    popupAnchor: [0, -(half + 3)],
    tooltipAnchor: [0, -(half + 3)],
  });
  const m = L.marker(toLL(p), { icon, riseOnHover: true, title: p.name });
  m.bindTooltip(esc(p.name) + statusLabel(st), { direction: "top", className: "tt", offset: [0, -2] });
  m.bindPopup(() => popupHtml(p), {
    closeButton: false,
    maxWidth: 300,
    autoPanPaddingTopLeft: [window.innerWidth > 780 ? 372 : 24, 30],
    autoPanPaddingBottomRight: [30, 30],
  });
  markers.set(key, m);
}

function buildMarkers() {
  markers.forEach(m => { if (map.hasLayer(m)) map.removeLayer(m); });
  markers.clear();
  PLACES.forEach(makeMarker);
  // Les marqueurs sont ajoutés à la carte par render() selon les filtres.
}

function refreshMarker(key) {
  const p = placeByKey.get(key), m = markers.get(key);
  if (!p || !m) return;
  const el = m.getElement();
  const st = statusOf(p);
  if (el) {
    el.classList.remove("st-dream", "st-planned", "st-visited");
    el.classList.add("st-" + st);
  }
  m.setTooltipContent(esc(p.name) + statusLabel(st));
}

/* ---------- Fiche lieu (popup) ---------- */
function popupHtml(p) {
  const key = keyOf(p), r = REGIONS[p.region], m = metaOf(p);
  const tripOpts = store.trips.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
  const photo = m.photo
    ? `<div class="pop-photo"><img src="${m.photo}" alt="Photo de ${esc(p.name)}"><button type="button" class="pop-link danger" data-act="photo-del">Retirer la photo</button></div>`
    : `<label class="pop-photo-add">📷 Ajouter une photo<input type="file" accept="image/*" data-act="photo" hidden></label>`;
  const when = m.status === "visited"
    ? `<div class="pop-when"><label>Visité le <input type="date" data-act="date" value="${esc(m.visitedAt)}"></label></div>`
    : "";
  return `
    <div class="pop" data-key="${esc(key)}">
      <div class="pop-region" style="--c:${r.color}"><i></i>${esc(r.label)}</div>
      <div class="pop-name">${esc(p.name)}</div>
      <div class="pop-sub">${esc(p.sub)}</div>
      <div class="pop-status" role="group" aria-label="Statut du lieu">
        ${STATUS_KEYS.map(s => `<button type="button" data-act="status" data-status="${s}" class="${m.status === s ? "on " + s : ""}">${STATUS[s].label}</button>`).join("")}
      </div>
      ${when}
      ${photo}
      <textarea class="pop-note" data-act="note" rows="2" maxlength="4000" placeholder="Note perso : pourquoi, quand, avec qui…">${esc(m.note)}</textarea>
      <div class="pop-trip-row">
        <select data-act="trip-pick" aria-label="Ajouter à un voyage">
          <option value="">+ Ajouter à un voyage…</option>
          ${tripOpts}
          <option value="__new">Nouveau voyage…</option>
        </select>
      </div>
      <div class="pop-foot">
        <span class="pop-coords">${p.lat.toFixed(3)}°, ${p.lng.toFixed(3)}°</span>
        ${p.custom ? `<button type="button" class="pop-link danger" data-act="delete">Supprimer</button>` : ""}
      </div>
    </div>`;
}

/* ---------- Rendu (marqueurs + liste + progression) ---------- */
const listEl  = $("list");
const countEl = $("count");

function hay(p) {
  return norm([p.name, p.sub, REGIONS[p.region].label, metaOf(p).note].join(" "));
}
function matchesFilters(p, q) {
  if (state.statusFilter && statusOf(p) !== state.statusFilter) return false;
  if (q && !hay(p).includes(q)) return false;
  return true;
}

function render() {
  const q = norm(state.query.trim());
  let shown = 0;

  PLACES.forEach(p => {
    const key = keyOf(p);
    const vis = state.active.has(p.region) && matchesFilters(p, q);
    const m = markers.get(key);
    if (!m) return;
    const onMap = map.hasLayer(m);
    if (vis && !onMap) m.addTo(map);
    else if (!vis && onMap) m.removeFrom(map);
    if (vis) shown++;
  });

  listEl.innerHTML = "";
  for (const key of Object.keys(REGIONS)) {
    const r = REGIONS[key];
    const on = state.active.has(key);
    const all = PLACES.filter(p => p.region === key);
    if (!all.length) continue;
    const items = all.filter(p => matchesFilters(p, q));
    if (!items.length) continue;

    const sec = document.createElement("section");
    sec.className = "region" + (on ? "" : " off");
    sec.dataset.region = key;
    sec.innerHTML = `
      <button type="button" class="r-head" data-region="${key}" aria-pressed="${on}" title="${on ? "Masquer" : "Afficher"} la région">
        <span class="r-dot" style="--c:${r.color}"></span>
        <span class="r-name">${esc(r.label)}</span>
        <span class="r-count">${items.length}</span>
        <span class="r-state">${on ? "masquer" : "afficher"}</span>
      </button>
      <div class="r-items">
        ${items.map(p => {
          const st = statusOf(p);
          return `
          <button type="button" class="item${state.activeTrip && tripHas(p) ? "" : ""}" data-key="${esc(keyOf(p))}">
            <span class="st-dot ${st}" title="${STATUS[st].label}"></span>
            <span class="i-name">${esc(p.name)}</span>
            <span class="i-sub">${esc(p.sub)}</span>
          </button>`;
        }).join("")}
      </div>`;
    listEl.appendChild(sec);
  }

  if (!listEl.children.length) {
    const extra = state.statusFilter ? ` (filtre « ${STATUS[state.statusFilter].label} » actif)` : "";
    listEl.innerHTML = `<div class="empty">Aucun lieu ne correspond${state.query.trim() ? ` à « ${esc(state.query.trim())} »` : ""}${esc(extra)}.</div>`;
  }

  const total = PLACES.length;
  const nRegions = Object.keys(REGIONS).length;
  countEl.textContent = shown === total
    ? `${total} lieux · ${nRegions} régions`
    : `${shown} lieu${shown > 1 ? "x" : ""} affiché${shown > 1 ? "s" : ""} sur ${total}`;

  updateProgress();
}

function tripHas(p) {
  const t = store.trips.find(x => x.id === state.activeTrip);
  return !!(t && t.steps.includes(keyOf(p)));
}

function updateProgress() {
  countryStats = computeCountries();
  const total = PLACES.length;
  let v = 0, pl = 0;
  PLACES.forEach(p => { const s = statusOf(p); if (s === "visited") v++; else if (s === "planned") pl++; });
  const d = total - v - pl;
  $("nVisited").textContent = v;
  $("nPlanned").textContent = pl;
  $("nDream").textContent = d;
  $("barVisited").style.width = total ? (v / total * 100) + "%" : "0%";
  $("barPlanned").style.width = total ? (pl / total * 100) + "%" : "0%";
  $("barDream").style.width = total ? (d / total * 100) + "%" : "0%";
  let cv = 0;
  countryStats.forEach(e => { if (e.visited) cv++; });
  $("nCountries").textContent = `${cv} pays visité${cv > 1 ? "s" : ""} / ${countryStats.size}`;
  document.querySelectorAll(".lg[data-status]").forEach(b => b.classList.toggle("on", state.statusFilter === b.dataset.status));
}

/* Après toute modification d'un lieu : marqueur, carte, liste, stats, popup. */
function afterPlaceChange(key, updatePopup) {
  countryStats = computeCountries();
  paintBase(state.style);
  if (key) refreshMarker(key);
  render();
  renderTrips();
  renderStats();
  if (updatePopup && key) {
    const p = placeByKey.get(key), m = markers.get(key);
    if (p && m && m.isPopupOpen()) {
      m.setPopupContent(popupHtml(p));
      window.setTimeout(() => ensurePopupVisible(m), 40);
    }
  }
}

/* Si la popup s'agrandit (photo, date…) et passe sous le panneau ou hors écran,
   on décale la carte pour qu'elle reste entièrement visible. */
function ensurePopupVisible(m) {
  const pop = m.getPopup && m.getPopup();
  if (!pop || !m.isPopupOpen()) return;
  const el = pop.getElement();
  if (!el) return;
  const r = el.getBoundingClientRect();
  const topLimit = window.innerWidth <= 780 ? $("panel").getBoundingClientRect().bottom : 8;
  const overflowTop = topLimit + 8 - r.top;
  if (overflowTop > 0) map.panBy([0, -overflowTop], { animate: true, duration: 0.25 });
}
// Toute popup ouverte (clic sur un marqueur, vol depuis la liste…) est recadrée
// sous le panneau une fois que Leaflet a fini son propre déplacement.
map.on("popupopen", e => {
  const src = e.popup && e.popup._source;
  if (src && src.getPopup) window.setTimeout(() => ensurePopupVisible(src), 140);
});

/* ---------- Statuts, notes, photos (événements délégués dans la popup) ---------- */
function setStatus(key, st) {
  const cur = Object.assign({}, DEFAULT_META, store.places[key] || {});
  cur.status = st;
  if (st === "visited" && !cur.visitedAt) cur.visitedAt = new Date().toISOString().slice(0, 10);
  store.places[key] = cur;
  persist();
  afterPlaceChange(key, true);
}

function addPhoto(key, file) {
  if (!file || !/^image\//.test(file.type)) { toast("Fichier image attendu."); return; }
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    const MAX = 640;
    const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    cv.getContext("2d").drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(url);
    let data = "";
    try { data = cv.toDataURL("image/jpeg", 0.72); } catch (err) { toast("Impossible de lire cette image."); return; }
    store.places[key] = Object.assign({}, DEFAULT_META, store.places[key] || {}, { photo: data });
    persist();
    afterPlaceChange(key, true);
    toast("Photo ajoutée (enregistrée localement).");
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("Image illisible."); };
  img.src = url;
}

document.addEventListener("click", e => {
  const btn = e.target.closest && e.target.closest(".leaflet-popup [data-act]");
  if (!btn || btn.tagName === "SELECT" || btn.tagName === "TEXTAREA") return;
  const pop = btn.closest(".pop");
  if (!pop) return;
  const key = pop.dataset.key, p = placeByKey.get(key);
  if (!p) return;
  const act = btn.dataset.act;
  if (act === "status") setStatus(key, btn.dataset.status);
  else if (act === "photo-del") {
    store.places[key] = Object.assign({}, DEFAULT_META, store.places[key] || {}, { photo: "" });
    persist();
    afterPlaceChange(key, true);
    toast("Photo retirée.");
  }
  else if (act === "delete") deleteCustomPlace(key);
});

document.addEventListener("input", e => {
  const ta = e.target.closest && e.target.closest(".leaflet-popup textarea[data-act='note']");
  if (!ta) return;
  const key = ta.closest(".pop").dataset.key;
  store.places[key] = Object.assign({}, DEFAULT_META, store.places[key] || {}, { note: ta.value });
  persist();
});

document.addEventListener("change", e => {
  const el = e.target;
  if (!el || !el.closest) return;
  if (el.matches(".leaflet-popup [data-act='photo']")) {
    const f = el.files && el.files[0];
    if (f) addPhoto(el.closest(".pop").dataset.key, f);
    el.value = "";
  } else if (el.matches(".leaflet-popup [data-act='date']")) {
    const key = el.closest(".pop").dataset.key;
    store.places[key] = Object.assign({}, DEFAULT_META, store.places[key] || {}, { visitedAt: el.value });
    persist();
  } else if (el.matches(".leaflet-popup [data-act='trip-pick']")) {
    const key = el.closest(".pop").dataset.key, v = el.value;
    el.value = "";
    if (!v) return;
    if (v === "__new") openTripModal(null, key);
    else addStepToTrip(v, key);
  }
});

/* ---------- Interactions liste / filtres / onglets ---------- */
listEl.addEventListener("click", e => {
  const head = e.target.closest(".r-head");
  if (head) {
    const key = head.dataset.region;
    if (state.active.has(key)) state.active.delete(key); else state.active.add(key);
    render();
    return;
  }
  const item = e.target.closest(".item");
  if (item) goTo(item.dataset.key);
});

document.querySelectorAll(".lg[data-status]").forEach(btn => {
  btn.addEventListener("click", () => {
    const st = btn.dataset.status;
    state.statusFilter = state.statusFilter === st ? null : st;
    switchTab("places");
    render();
  });
});

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll("#tabs button").forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  ["places", "trips", "stats"].forEach(t => { $("view-" + t).hidden = t !== tab; });
  if (tab !== "places") map.closePopup();
  if (tab === "trips") renderTrips();
  if (tab === "stats") renderStats();
}
document.querySelectorAll("#tabs button").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));

/* Zoom d'arrivée : au moins 5, et suffisamment proche pour que le marqueur
   ne soit pas recouvert par un voisin (ex. Gardaland / Movieland, Osaka / USJ). */
function arrivalZoom(key) {
  const p = placeByKey.get(key);
  for (let z = 5; z <= 10; z += 0.25) {
    const k = Math.pow(2, z);                 // pixels par degré
    let clash = false;
    PLACES.forEach(q => {
      if (keyOf(q) === key) return;
      const m = markers.get(keyOf(q));
      if (!m || !map.hasLayer(m)) return;
      if (Math.hypot((q.lng - p.lng) * k, (q.lat - p.lat) * k) < 26) clash = true;
    });
    if (!clash) return z;
  }
  return 10;
}

function goTo(key) {
  const p = placeByKey.get(key);
  if (!p) return;
  if (!state.active.has(p.region)) state.active.add(p.region);
  if (state.statusFilter && statusOf(p) !== state.statusFilter) state.statusFilter = null;
  render();
  const m = markers.get(key);
  if (!m) return;
  listEl.querySelectorAll(".item").forEach(el => el.classList.toggle("active", el.dataset.key === key));

  const z = arrivalZoom(key);
  const ll = toLL(p);
  // Petit écran : le panneau recouvre le haut de la carte. On décale le centre du vol
  // vers le haut pour que le marqueur (et sa fiche, ouverte au-dessus) restent visibles.
  let shift = 0;
  if (window.innerWidth <= 780) {
    const pb = $("panel").getBoundingClientRect();
    const visibleCenter = pb.bottom + (window.innerHeight - pb.bottom) * 0.45;
    shift = Math.max(0, visibleCenter - window.innerHeight / 2);
  }
  map.flyTo([ll[0] + shift / Math.pow(2, z), ll[1]], z, { duration: 0.9 });
  window.setTimeout(() => {
    if (map.hasLayer(m)) m.openPopup();
  }, 950);
}

function fitAll(animate = true) {
  if (state.active.size === 0) {
    state.active = new Set(Object.keys(REGIONS));
    render();
  }
  const pts = PLACES
    .filter(p => state.active.has(p.region) && (!state.statusFilter || statusOf(p) === state.statusFilter))
    .map(toLL);
  if (!pts.length) return;
  const mobile = window.innerWidth <= 780;
  map.closePopup();
  map.fitBounds(L.latLngBounds(pts), {
    paddingTopLeft: mobile ? [16, Math.round(18 + window.innerHeight * 0.46)] : [376, 40],
    paddingBottomRight: mobile ? [16, 18] : [40, 40],
    maxZoom: 4.25,
    animate,
    duration: 0.8,
  });
}

$("q").addEventListener("input", e => {
  state.query = e.target.value;
  render();
});

$("reset").addEventListener("click", () => {
  listEl.scrollTo({ top: 0, behavior: "smooth" });
  if (state.activeTrip) hideRoute();
  fitAll(true);
});

/* ---------- Thème clair / nuit ---------- */
function applyStyle(v) {
  state.style = v;
  paintBase(v);
  document.body.classList.toggle("dark", v === "dark");
  syncLabels();
  document.querySelectorAll("#styleSeg button").forEach(b => b.classList.toggle("on", b.dataset.style === v));
}
document.querySelectorAll("#styleSeg button").forEach(btn => {
  btn.addEventListener("click", () => {
    const v = btn.dataset.style;
    if (v === state.style) return;
    store.style = v;
    persist();
    applyStyle(v);
  });
});

/* ---------- Voyages / itinéraires ---------- */
let tripDraft = null;

function tripPlaces(trip) {
  const out = [];
  trip.steps.forEach(k => { const p = placeByKey.get(k); if (p) out.push(p); });
  return out;
}
function stepsKm(steps) {
  const ps = steps.map(k => placeByKey.get(k)).filter(Boolean);
  let d = 0;
  for (let i = 1; i < ps.length; i++) d += haversine(ps[i - 1], ps[i]);
  return d;
}
function tripDates(t) {
  if (!t.start && !t.end) return "";
  if (t.start && t.end) return `${fmtDay(t.start)} → ${fmtDay(t.end)}`;
  return t.start ? `Dès le ${fmtDay(t.start)}` : `Jusqu'au ${fmtDay(t.end)}`;
}

function renderTrips() {
  $("nTrips").textContent = store.trips.length;
  const el = $("tripsList");
  if (!store.trips.length) {
    el.innerHTML = `<div class="empty">
      <p>Aucun voyage pour l'instant.</p>
      <p class="empty-sub">Regroupez vos lieux en itinéraires : « Japon 2027 », « Road trip Islande »… La carte trace alors la route et calcule les distances.</p>
      <button type="button" class="btn btn-primary" data-trip-act="new">+ Créer un voyage</button>
    </div>`;
    return;
  }
  el.innerHTML = `<div class="trip-toolbar"><button type="button" class="btn btn-primary" data-trip-act="new">+ Nouveau voyage</button></div>` +
    store.trips.map(t => {
      const ps = tripPlaces(t), dates = tripDates(t);
      const km = Math.round(stepsKm(t.steps));
      const active = state.activeTrip === t.id;
      return `<article class="trip-card${active ? " active" : ""}" data-id="${esc(t.id)}">
        <div class="tc-top"><b class="tc-name">${esc(t.name)}</b>${dates ? `<span class="tc-dates">${esc(dates)}</span>` : ""}</div>
        <div class="tc-meta">${ps.length} étape${ps.length > 1 ? "s" : ""}${ps.length > 1 ? ` · ${km.toLocaleString("fr-FR")} km à vol d'oiseau` : ""}</div>
        ${ps.length ? `<div class="tc-steps">${ps.map(p => esc(p.name)).join(" → ")}</div>` : `<div class="tc-steps muted">Aucune étape pour l'instant</div>`}
        ${t.note ? `<div class="tc-note">${esc(t.note)}</div>` : ""}
        <div class="tc-actions">
          <button type="button" class="mini${active ? " on" : ""}" data-trip-act="show" data-id="${esc(t.id)}">${active ? "Masquer l'itinéraire" : "Voir sur la carte"}</button>
          <button type="button" class="mini" data-trip-act="edit" data-id="${esc(t.id)}">Modifier</button>
          <button type="button" class="mini danger" data-trip-act="delete" data-id="${esc(t.id)}">Supprimer</button>
        </div>
      </article>`;
    }).join("");
}

$("tripsList").addEventListener("click", e => {
  const b = e.target.closest("[data-trip-act]");
  if (!b) return;
  const act = b.dataset.tripAct, id = b.dataset.id;
  if (act === "new") openTripModal(null);
  else if (act === "edit") openTripModal(id);
  else if (act === "delete") {
    const t = store.trips.find(x => x.id === id);
    if (!t) return;
    if (!confirm(`Supprimer le voyage « ${t.name} » ?`)) return;
    store.trips = store.trips.filter(x => x.id !== id);
    if (state.activeTrip === id) hideRoute();
    persist();
    renderTrips();
    toast("Voyage supprimé.");
  } else if (act === "show") {
    if (state.activeTrip === id) hideRoute(); else showRoute(id);
    renderTrips();
  }
});

function clearRouteLayer() {
  if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
}
function hideRoute(redraw = true) {
  clearRouteLayer();
  state.activeTrip = null;
  if (redraw) renderTrips();
}
function showRoute(id) {
  const t = store.trips.find(x => x.id === id);
  if (!t) return;
  const ps = tripPlaces(t);
  if (!ps.length) { toast("Ce voyage n'a pas encore d'étape."); return; }
  clearRouteLayer();
  state.activeTrip = id;
  const ll = ps.map(toLL);
  routeLine = L.polyline(ll, {
    color: BASE_THEMES[state.style].route, weight: 3, opacity: 0.85,
    dashArray: "1 9", lineCap: "round", interactive: false,
  }).addTo(map);
  const mobile = window.innerWidth <= 780;
  map.closePopup();
  map.fitBounds(L.latLngBounds(ll), {
    paddingTopLeft: mobile ? [16, Math.round(18 + window.innerHeight * 0.46)] : [376, 40],
    paddingBottomRight: mobile ? [16, 18] : [40, 40],
    maxZoom: 7, animate: true, duration: 0.8,
  });
  toast(`Itinéraire « ${t.name} » affiché.`);
}

function addStepToTrip(tripId, key) {
  const t = store.trips.find(x => x.id === tripId);
  if (!t) return;
  if (t.steps.includes(key)) { toast(`Déjà dans « ${t.name} ».`); return; }
  t.steps.push(key);
  persist();
  renderTrips();
  renderStats();
  if (state.activeTrip === tripId) showRoute(tripId);
  toast(`Ajouté à « ${t.name} ».`);
}

function renderTripSteps() {
  const ol = $("tripSteps");
  const n = tripDraft.steps.length;
  $("tripStepsCount").textContent = n ? `${n} étape${n > 1 ? "s" : ""} · ${Math.round(stepsKm(tripDraft.steps)).toLocaleString("fr-FR")} km` : "";
  if (!n) {
    ol.innerHTML = `<li class="step-empty">Aucune étape : ajoutez des lieux ci-dessous.</li>`;
    return;
  }
  ol.innerHTML = tripDraft.steps.map((k, i) => {
    const p = placeByKey.get(k);
    return `<li class="step" data-i="${i}">
      <span class="step-n">${i + 1}</span>
      <span class="step-name">${esc(p ? p.name : k)}<small>${esc(p ? p.sub : "lieu supprimé")}</small></span>
      <button type="button" class="mini" data-step-act="up" ${i === 0 ? "disabled" : ""} title="Monter" aria-label="Monter">▲</button>
      <button type="button" class="mini" data-step-act="down" ${i === n - 1 ? "disabled" : ""} title="Descendre" aria-label="Descendre">▼</button>
      <button type="button" class="mini danger" data-step-act="remove" title="Retirer" aria-label="Retirer">✕</button>
    </li>`;
  }).join("");
}

function openTripModal(id, presetKey) {
  const existing = id ? store.trips.find(t => t.id === id) : null;
  tripDraft = existing
    ? { id: existing.id, name: existing.name, start: existing.start, end: existing.end, note: existing.note, steps: existing.steps.slice() }
    : { id: null, name: "", start: "", end: "", note: "", steps: presetKey ? [presetKey] : [] };
  $("tripModalTitle").textContent = existing ? "Modifier le voyage" : "Nouveau voyage";
  const f = $("tripForm");
  f.name.value = tripDraft.name;
  f.start.value = tripDraft.start;
  f.end.value = tripDraft.end;
  f.note.value = tripDraft.note;
  $("tripDeleteBtn").hidden = !existing;
  $("tripError").hidden = true;

  const sel = $("tripAddSel");
  let html = `<option value="">Choisir un lieu…</option>`;
  for (const [rk, r] of Object.entries(REGIONS)) {
    const ps = PLACES.filter(p => p.region === rk);
    if (!ps.length) continue;
    html += `<optgroup label="${esc(r.label)}">` + ps.map(p => `<option value="${esc(keyOf(p))}">${esc(p.name)} — ${esc(p.sub)}</option>`).join("") + `</optgroup>`;
  }
  sel.innerHTML = html;
  renderTripSteps();
  openOverlay("tripModal");
  window.setTimeout(() => { if (!existing) f.name.focus(); }, 40);
}

$("tripAddBtn").addEventListener("click", () => {
  const sel = $("tripAddSel");
  const k = sel.value;
  if (!k || !tripDraft) return;
  if (tripDraft.steps.includes(k)) { toast("Ce lieu est déjà dans le voyage."); return; }
  tripDraft.steps.push(k);
  sel.value = "";
  renderTripSteps();
});

$("tripSteps").addEventListener("click", e => {
  const b = e.target.closest("[data-step-act]");
  if (!b || !tripDraft) return;
  const i = +b.closest(".step").dataset.i, act = b.dataset.stepAct, arr = tripDraft.steps;
  if (act === "up" && i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; }
  else if (act === "down" && i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; }
  else if (act === "remove") { arr.splice(i, 1); }
  renderTripSteps();
});

$("tripForm").addEventListener("submit", e => {
  e.preventDefault();
  if (!tripDraft) return;
  const f = e.currentTarget;
  const name = f.name.value.trim();
  const err = msg => { const el = $("tripError"); el.textContent = msg; el.hidden = false; };
  if (!name) return err("Donnez un nom à ce voyage.");
  if (f.start.value && f.end.value && f.end.value < f.start.value) return err("La date de fin est antérieure à la date de début.");
  tripDraft.name = name.slice(0, 80);
  tripDraft.start = f.start.value;
  tripDraft.end = f.end.value;
  tripDraft.note = f.note.value.trim().slice(0, 4000);

  let id = tripDraft.id;
  if (id) {
    const t = store.trips.find(x => x.id === id);
    if (t) Object.assign(t, { name: tripDraft.name, start: tripDraft.start, end: tripDraft.end, note: tripDraft.note, steps: tripDraft.steps.slice() });
  } else {
    id = uid("t:");
    store.trips.push({ id, name: tripDraft.name, start: tripDraft.start, end: tripDraft.end, note: tripDraft.note, steps: tripDraft.steps.slice() });
  }
  persist();
  closeOverlays();
  const wasActive = state.activeTrip === id;
  renderTrips();
  if (wasActive) showRoute(id);
  switchTab("trips");
  renderStats();
  toast("Voyage enregistré.");
});

$("tripDeleteBtn").addEventListener("click", () => {
  if (!tripDraft || !tripDraft.id) return;
  const t = store.trips.find(x => x.id === tripDraft.id);
  if (!t) return;
  if (!confirm(`Supprimer le voyage « ${t.name} » ?`)) return;
  store.trips = store.trips.filter(x => x.id !== t.id);
  if (state.activeTrip === t.id) hideRoute(false);
  persist();
  closeOverlays();
  renderTrips();
  toast("Voyage supprimé.");
});

/* ---------- Statistiques (onglet Progrès) ---------- */
function renderStats() {
  countryStats = computeCountries();
  const total = PLACES.length;
  let v = 0, pl = 0;
  PLACES.forEach(p => { const s = statusOf(p); if (s === "visited") v++; else if (s === "planned") pl++; });
  const pct = total ? Math.round(v / total * 100) : 0;
  let cv = 0, cp = 0, cd = 0;
  const entryStatus = e => (e.visited ? "visited" : e.planned ? "planned" : "dream");
  countryStats.forEach(e => { const s = entryStatus(e); if (s === "visited") cv++; else if (s === "planned") cp++; else cd++; });

  const regionRows = Object.entries(REGIONS).map(([rk, r]) => {
    const ps = PLACES.filter(p => p.region === rk);
    if (!ps.length) return "";
    let rv = 0, rp = 0;
    ps.forEach(p => { const s = statusOf(p); if (s === "visited") rv++; else if (s === "planned") rp++; });
    return `<div class="stat-row">
      <div class="sr-top">
        <span class="sr-name" style="--c:${r.color}"><i></i>${esc(r.label)}</span>
        <span class="sr-num">${rv} visité${rv > 1 ? "s" : ""}${rp ? ` · ${rp} prévu${rp > 1 ? "s" : ""}` : ""} / ${ps.length}</span>
      </div>
      <div class="sr-bar"><span class="sv" style="width:${(rv / ps.length * 100).toFixed(1)}%"></span><span class="sp" style="width:${(rp / ps.length * 100).toFixed(1)}%"></span></div>
    </div>`;
  }).join("");

  const chips = st => {
    const arr = [...countryStats.entries()].filter(([, e]) => entryStatus(e) === st).map(([n]) => n);
    if (!arr.length) return `<span class="muted">Aucun pour l'instant.</span>`;
    return arr.map(n => `<span class="chip ${st}">${esc(n)}</span>`).join("");
  };

  $("statsList").innerHTML = `
    <div class="stat-grid">
      <div class="stat"><b>${v}</b><span>lieu${v > 1 ? "x" : ""} visité${v > 1 ? "s" : ""}</span></div>
      <div class="stat"><b>${pct}%</b><span>du carnet exploré</span></div>
      <div class="stat"><b>${cv}</b><span>pays visité${cv > 1 ? "s" : ""} / ${countryStats.size}</span></div>
      <div class="stat"><b>${pl}</b><span>lieu${pl > 1 ? "x" : ""} prévu${pl > 1 ? "s" : ""}</span></div>
    </div>
    <section class="stat-sec"><h3>Par région</h3>${regionRows}</section>
    <section class="stat-sec"><h3>Pays visités <span class="h-n">${cv}</span></h3><div class="chips-wrap">${chips("visited")}</div></section>
    <section class="stat-sec"><h3>Pays prévus <span class="h-n">${cp}</span></h3><div class="chips-wrap">${chips("planned")}</div></section>
    <section class="stat-sec"><h3>Pays rêvés <span class="h-n">${cd}</span></h3><div class="chips-wrap">${chips("dream")}</div></section>
    <p class="hint stats-hint">Les pays de la carte se colorent selon votre avancement :<i class="d visited"></i>visité ·<i class="d planned"></i>prévu ·<i class="d dream"></i>rêvé.</p>`;
}

/* ---------- Modales (ajout de lieu, voyage) ---------- */
function openOverlay(id) { $(id).hidden = false; }
function closeOverlays() { $("placeModal").hidden = true; $("tripModal").hidden = true; dataMenu.hidden = true; }

["placeModal", "tripModal"].forEach(id => {
  $(id).addEventListener("click", e => { if (e.target === $(id)) closeOverlays(); });
});
document.addEventListener("click", e => {
  if (e.target.closest && e.target.closest("[data-close]")) closeOverlays();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeOverlays();
});

function openPlaceModal() {
  const f = $("placeForm");
  f.reset();
  $("placeError").hidden = true;
  openOverlay("placeModal");
  window.setTimeout(() => f.name.focus(), 40);
}
$("addPlace").addEventListener("click", openPlaceModal);

$("placeForm").addEventListener("submit", e => {
  e.preventDefault();
  const f = e.currentTarget;
  const name = f.name.value.trim(), sub = f.sub.value.trim(), region = f.region.value;
  const lat = parseFloat(String(f.lat.value).replace(",", ".")), lng = parseFloat(String(f.lng.value).replace(",", "."));
  const err = msg => { const el = $("placeError"); el.textContent = msg; el.hidden = false; };
  if (!name) return err("Indiquez un nom pour ce lieu.");
  if (!sub) return err("Indiquez le pays, par exemple « France · Bretagne ».");
  if (!REGIONS[region]) return err("Choisissez une région.");
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return err("Latitude invalide (entre -90 et 90).");
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return err("Longitude invalide (entre -180 et 180).");
  if (PLACES.some(p => norm(p.name) === norm(name))) return err("Ce nom existe déjà dans le carnet.");

  const c = {
    id: uid("c:"), region,
    name: name.slice(0, 60), sub: sub.slice(0, 60),
    lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4,
  };
  store.custom.push(c);
  const p = { id: c.id, custom: true, region: c.region, name: c.name, sub: c.sub, lat: c.lat, lng: c.lng };
  PLACES.push(p);
  placeByKey.set(c.id, p);
  makeMarker(p);
  persist();
  closeOverlays();
  state.active.add(region);
  state.statusFilter = null;
  state.query = "";
  $("q").value = "";
  render();
  renderTrips();
  goTo(c.id);
  toast("Lieu ajouté au carnet.");
});

function deleteCustomPlace(key) {
  const p = placeByKey.get(key);
  if (!p || !p.custom) return;
  if (!confirm(`Supprimer « ${p.name} » du carnet ?`)) return;
  map.closePopup();
  const i = PLACES.indexOf(p);
  if (i >= 0) PLACES.splice(i, 1);
  placeByKey.delete(key);
  store.custom = store.custom.filter(c => c.id !== key);
  delete store.places[key];
  store.trips.forEach(t => { t.steps = t.steps.filter(k => k !== key); });
  buildMarkers();
  persist();
  afterPlaceChange(null, false);
  if (state.activeTrip) showRoute(state.activeTrip);
  toast("Lieu supprimé.");
}

/* ---------- Données : export / import / effacement ---------- */
const dataMenu = $("dataMenu");
$("dataBtn").addEventListener("click", e => {
  e.stopPropagation();
  dataMenu.hidden = !dataMenu.hidden;
  $("dataBtn").setAttribute("aria-expanded", dataMenu.hidden ? "false" : "true");
});
document.addEventListener("click", e => {
  if (!dataMenu.hidden && !(e.target.closest && (e.target.closest("#dataMenu") || e.target.closest("#dataBtn")))) {
    dataMenu.hidden = true;
    $("dataBtn").setAttribute("aria-expanded", "false");
  }
});
dataMenu.addEventListener("click", e => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  dataMenu.hidden = true;
  $("dataBtn").setAttribute("aria-expanded", "false");
  if (b.dataset.act === "export") exportData();
  else if (b.dataset.act === "import") $("importFile").click();
  else if (b.dataset.act === "wipe") wipeData();
});

function exportData() {
  const payload = JSON.stringify(Object.assign({ app: "carnet-voyage", exportedAt: new Date().toISOString() }, store), null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `carnet-voyage-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast("Carnet exporté (fichier .json).");
}

$("importFile").addEventListener("change", e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    let parsed;
    try { parsed = sanitizeStore(JSON.parse(String(reader.result))); }
    catch (err) { toast("Fichier illisible : ce n'est pas un export du carnet."); return; }
    if (!parsed.places && !parsed.custom.length && !parsed.trips.length) { toast("Ce fichier ne contient aucune donnée du carnet."); return; }
    if (!confirm("Remplacer vos données actuelles (statuts, notes, photos, lieux ajoutés, voyages) par ce fichier ?")) return;
    store = parsed;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (err) {}
    location.reload();
  };
  reader.readAsText(f);
});

function wipeData() {
  if (!confirm("Effacer toutes vos données (statuts, notes, photos, lieux ajoutés, voyages) ?")) return;
  if (!confirm("Confirmer une dernière fois : cette action est irréversible.")) return;
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  store = emptyStore();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch (e) {}
  location.reload();
}

/* ---------- Toast ---------- */
let toastTimer = 0;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add("show"));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove("show");
    window.setTimeout(() => { el.hidden = true; }, 250);
  }, 2600);
}

/* ---------- Démarrage ---------- */
indexPlaces();
countryStats = computeCountries();

$("placeRegion").innerHTML = Object.entries(REGIONS)
  .map(([k, r]) => `<option value="${k}">${esc(r.label)}</option>`).join("");

buildMarkers();
render();
fitAll(false);
applyStyle(state.style);
switchTab("places");
renderTrips();
renderStats();

/* ---------- PWA (uniquement en http/https ; ignoré en file://) ---------- */
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
}

// Accès de debug (console / vérifications)
window.__map = map;
window.__places = PLACES;
window.__app = {
  state, markers,
  getStore: () => store,
  computeCountries,
  goTo, showRoute, hideRoute, render, renderTrips, renderStats,
  switchTab, openTripModal, setStatus,
};
})();
