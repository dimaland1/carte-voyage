# Mes destinations · Carnet de voyage

Carnet de voyage personnel **100 % local** : une carte du monde vectorielle, 126 lieux (dont 45 parcs d'attraction), des statuts *Rêve / Prévu / Visité*, des notes et photos par lieu, des pays colorés selon l'avancement, des statistiques et des itinéraires de voyage. Aucune donnée ne quitte l'appareil, aucun compte, aucune API externe.

![Aperçu](icons/icon-192.png)

## Fonctionnalités

- **Carte du monde vectorielle** (Natural Earth 1:50m, domaine public) générée localement, nette jusqu'au niveau « parc » (zoom 10), thèmes clair et nuit.
- **126 lieux** dans 7 sections : Amérique du Nord, Europe, Afrique, Moyen-Orient, Asie centrale, Asie · Est & Sud-Est, Parcs d'attraction.
- **Fiche lieu** au clic : statut (Rêve / Prévu / Visité, avec date), note personnelle, photo (compressée et stockée localement), ajout direct à un voyage.
- **Filtres** : recherche (nom, pays, note), filtre par statut via la barre de progression, masquage de régions.
- **Pays colorés** sur la carte selon l'avancement (visité / prévu / rêvé) + infobulle par pays.
- **Onglet Voyages** : création d'itinéraires (dates, note, étapes ordonnées, réordonnancement), tracé sur la carte, distance totale à vol d'oiseau.
- **Onglet Progrès** : lieux visités, % du carnet, pays visités / prévus / rêvés, progression par région.
- **Ajout de lieux** depuis l'interface (nom, pays, région, coordonnées) — les lieux ajoutés peuvent être supprimés.
- **Sauvegarde locale automatique** (`localStorage`) + **export / import JSON** (sauvegarde, changement d'appareil).
- **PWA** : installable sur l'écran d'accueil, fonctionne hors-ligne (service worker) en https/http.

## Utilisation

Le plus simple : ouvrir `index.html` dans un navigateur (tout fonctionne, y compris le stockage local).
Pour le mode PWA / hors-ligne et un rendu identique à la production :

```bash
node tools/serve.mjs        # → http://localhost:5173/
```

1. Cliquez un lieu dans la liste ou sur un marqueur → sa fiche s'ouvre.
2. Choisissez **Rêve / Prévu / Visité**, écrivez une note, ajoutez une photo.
3. **+ Lieu** pour ajouter un endroit ; **⋯** pour exporter / importer / effacer vos données.
4. **Voyages** → « + Nouveau voyage » → ajoutez et ordonnez les étapes, puis « Voir sur la carte ».

> **Sauvegarde** : les données vivent dans le stockage du navigateur (lié à l'adresse du site). Pensez à cliquer **⋯ → Exporter le carnet** de temps en temps, ou avant de changer d'appareil. L'import remplace les données actuelles.

## Structure

```
carte-voyage/
├─ index.html              page (structure du panneau, modales)
├─ styles.css              styles (thèmes clair / nuit)
├─ app.js                  logique : carte, statuts, voyages, stats, PWA
├─ data.js                 REGIONS + PLACES (à éditer pour ajouter un lieu à la main)
├─ manifest.webmanifest    manifeste PWA
├─ sw.js                   service worker (coquille hors-ligne ; incrémenter CACHE à chaque MAJ)
├─ icons/                  icônes 192 / 512
├─ vendor/
│  ├─ leaflet.js|css       Leaflet 1.9.4 (copie locale)
│  ├─ world-base.js        polygones des pays (généré)
│  └─ world-labels-*.svg   étiquettes de pays (générées)
├─ tools/
│  ├─ build-world.mjs      régénère world-base.js + étiquettes depuis countries50m.geojson
│  ├─ make-icons.ps1       régénère les icônes
│  ├─ extract-data.mjs     (historique) extraction des données depuis l'ancien index.html
│  └─ serve.mjs            serveur statique local de test
└─ .github/workflows/pages.yml   déploiement GitHub Pages
```

### Ajouter un lieu à la main

Dans `data.js` :

```js
{ region: "eu", name: "Mont-Saint-Michel", sub: "France · Normandie", lat: 48.636, lng: -1.511 },
```

`sub` commence toujours par le **pays** (utilisé pour colorer le pays sur la carte), suivi éventuellement de ` · détail`.
Régions : `na` Amérique du Nord, `eu` Europe, `af` Afrique, `me` Moyen-Orient, `ca` Asie centrale, `as` Asie · Est & Sud-Est, `pk` Parcs d'attraction.

## Développement

```bash
node tools/build-world.mjs   # fond de carte + étiquettes (nécessite tools/countries50m.geojson)
powershell -File tools/make-icons.ps1   # icônes
node tools/serve.mjs         # test local http://localhost:5173/
```

Après une modification des fichiers mis en cache, incrémenter `CACHE` dans `sw.js` (ex. `carnet-voyage-v3` → `v4`).

## Déploiement (GitHub Pages)

Le workflow `.github/workflows/pages.yml` publie le dossier à chaque push sur `main`.
Dans le dépôt GitHub : **Settings → Pages → Build and deployment → Source : GitHub Actions**, puis pousser sur `main`.
Le site est ensuite disponible sur `https://<utilisateur>.github.io/<dépôt>/` (HTTPS requis pour le mode hors-ligne / installation sur mobile).

## Données et crédits

- Fond de carte : [Natural Earth](https://www.naturalearthdata.com/) 1:50m (domaine public).
- Bibliothèque cartographique : [Leaflet](https://leafletjs.com/) 1.9.4 (BSD-2-Clause), copiée dans `vendor/`.
- Aucune police, image ou ressource externe n'est chargée à l'exécution.

## Pistes suivantes

- Synchronisation entre appareils (facultative) ou export vers un fichier cloud.
- Photos multiples par lieu, carnet de bord daté.
- Calcul d'itinéraire routier réel (au lieu de la distance à vol d'oiseau).
- Tri/filtres par type d'activité (ville, nature, plage, parc).
