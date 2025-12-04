# Visionneuse 3D STL immersive

Application web réalisée pour la Nuit de l’Info : importez un fichier **STL**, visualisez-le avec **Three.js**, appliquez des effets avancés (X-Ray, wireframe, heatmap), lancez une **analyse géométrique automatique**, peignez le maillage par vertex et exportez vos rapports / maillages colorés.

---

## ✨ Fonctionnalités clés

- **Import drag & drop** (.stl, jusqu’à ~80 Mo / 150k faces) avec gestion d’erreurs.
- **Visionneuse Three.js** : OrbitControls, auto-centrage, grille paramétrable, différents fonds.
- **Modes visuels** :
  - Shaded (lumière studio)
  - Wireframe
  - X-Ray (shader Fresnel)
  - Heatmaps avancées (distance, épaisseur, courbure, stress, symétrie, torsion).
- **Analyse automatique** : dimensions, nombre de faces/vertices, surface, volume estimé, densité, hints d’impression.
- **Détection morphologique & AI Shape Interpreter** : heuristiques + texte généré (OpenAI) avec surnoms créatifs.
- **Rapports auto** :
  - Fiche descriptive + recommandations (PDF jsPDF).
  - Blueprint orthographique (front/side/top) exportable.
- **Printable quality & mesh doctor** : score d’imprimabilité, détection de parois fines/surplombs/trous, liste des anomalies.
- **Modes d’observation inédits** :
  - Exploded view continu + puzzle 3D magnétique.
  - Coupe magnétique (axe X/Y/Z) pour inspecter l’intérieur.
  - Story mode (camera auto-rotate + lore généré).
- **Mode créatif** : peinture par vertex (couleur + rayon) + palettes IA + export STL coloré.
- **Textures IA** : suggestions de matériaux (prompts) + projection triplanaire procédurale.
- **Physics playground** : simulation Cannon-es avec impulsion, animation procédurale.
- **Avatar mode & AR** : incrustation caméra frontale et session WebXR (Chrome mobile + ARCore, hit-test + reticule).

---

## 🧱 Stack & Architecture

- **Framework** : Next.js 16 (App Router) + React 19 + TypeScript.
- **3D** : Three.js (STLLoader, OrbitControls, STLExporter, shaders).
- **UI** : Tailwind CSS v4 (classes via `app/globals.css`).
- **Analyse** : helpers dans `lib/stl-analysis.ts` (surface, volume, heatmap, rapport).
- **Aucune API backend** : tout se passe côté client (fichiers locaux uniquement).

Structure principale :

- `app/page.tsx` – interface, logique de rendu Three.js, interactions utilisateur.
- `lib/stl-analysis.ts` – calculs métriques + génération de résumé.
- `lib/types.ts` – types partagés (modes, analyses, rapports).

---

## 🚀 Lancer le projet en local

```bash
npm install
npm run dev
# puis ouvrir http://localhost:3000
```

Autres scripts utiles :

```bash
npm run lint   # ESLint / TypeScript
npm run build  # build de production
npm start      # serveur sur le build
```

> Aucun fichier `.env` n’est requis : l’app ne contacte aucun service externe.

---

## 🧪 Tests & scénarios conseillés

1. Importer plusieurs STL (petit objet, mesh dense, modèle creux).
2. Vérifier chaque mode d’affichage et basculer rapidement entre eux.
3. Tester la heatmap + légende, puis revenir sur peinture et appliquer des couleurs.
4. Activer le mode Heatmap et explorer les couches Distance/Épaisseur/Stress.
5. Utiliser la coupe magnétique + slider puzzle/exploded pour inspecter l’intérieur.
6. Demander une palette IA (“style cyberpunk”), peindre quelques zones puis tester le texture shader.
7. Générer un rapport PDF, un blueprint et vérifier le score d’imprimabilité + liste des anomalies.
8. Lancer le story mode, lire la narration IA puis activer l’auto-rotate.
9. Tester le physics playground (impulsion) puis revenir en mode statique.
10. Sur mobile compatible : lancer l’AR, attendre le réticule et placer l’objet sur une table.

---

## 📦 Déploiement

Projet statique Next.js → compatible **Vercel**, **Netlify**, **Render** ou tout hébergeur Node.js :

1. `npm run build`
2. `npm start` (ou via plateforme choisie)

Aucune variable d’environnement n’est requise (les appels OpenAI sont facultatifs : fallback local). Privilégiez **HTTPS** si vous souhaitez proposer les expériences WebXR / partage natif / caméra.

---

## ⚙️ Limitations & pistes futures

- WebXR AR : nécessite Chrome Android + appareil ARCore (sinon message de fallback).
- Pas encore de simplification automatique du mesh (LOD). On peut ajouter `meshopt` ou un service worker dédié.
- Export STL coloré dépend du support de l’attribut `color` par le slicer ; prévoir une option glTF/GLB.
- Possibilité future : sauvegarder les rapports côté backend / générer des liens de partage permanents.

Bonne exploration et bonne Nuit de l’Info ! 🚀
