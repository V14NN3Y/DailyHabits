# Habitudes santé

Application web (PWA) hors ligne pour suivre sommeil, repas, sport et mesures.
Aucune donnée n'est envoyée sur Internet : tout reste dans IndexedDB, sur l'iPhone.

## Mise en ligne (GitHub Pages)
1. Dépôt GitHub › Settings › Pages.
2. Source : « Deploy from a branch », branche `main`, dossier `/ (root)`, Save.
3. Après 1 à 2 minutes, l'app est en ligne sur `https://<utilisateur>.github.io/<dépôt>/`.

## Installation sur iPhone
1. Ouvrir l'adresse dans **Safari**.
2. Partager › « Sur l'écran d'accueil » › Ajouter.
3. Toujours ouvrir l'app depuis l'icône (les données y sont rangées).
4. Exporter régulièrement (Réglages › Exporter en JSON) dans Fichiers › iCloud Drive.

## Fichiers
`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js` (hors ligne), `icon-180/192/512.png`.
