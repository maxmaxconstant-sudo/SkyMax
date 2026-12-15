# Sky Max — Pliages

Appli de comptage des pliages de parachutes (micro-entreprise Sky Max).

- **Téléphone** : onglet Pliages. Date du jour automatique, catégories URSSAF / Espèces, colonnes Solo / Tandem. Un appui sur un nom = un pliage (heure enregistrée). « Annuler » retire le dernier pliage après confirmation.
- **PC** : onglet Relevés. Récapitulatif par personne sur une période (dernier week-end par défaut), export tableur, rythme de pliage, tarifs.
- **Personnes** : fiches (contact, société, SIRET) et historique.

Technique : HTML, CSS et JavaScript sans compilation, PWA, Firebase (projet `jarvis`, connexion Google).
Données : `skymax/donnees` (tarifs), `skymax/donnees/personnes`, `skymax/donnees/pliages`.
Règle Firestore à coller dans la console : voir `firestore.rules`.

Tester sans Firebase : ajouter `?demo` à l'adresse (données fictives, restent sur l'appareil).
