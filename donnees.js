// Couche de données de Sky Max : Firebase (synchro téléphone ↔ PC, fonctionne hors réseau),
// ou un mode démo sur l'appareil (?demo).
//
// Firestore (tout est sous skymax/donnees, réservé au propriétaire) :
//  skymax/donnees                      = { prixSolo, prixTandem }
//  skymax/donnees/personnes/{id}       = { nom, prenom, nomFamille, societe, siret, tel, email, adresse, notes,
//                                          cat: 'urssaf'|'especes', solo: bool, tandem: bool, actif: bool,
//                                          dernier: { solo: ms, tandem: ms }, cree: ms }
//  skymax/donnees/pliages/{id}         = { personne, type: 'solo'|'tandem', cat, jour: 'AAAA-MM-JJ', t: ms, prix }
//
// Le téléphone n'écoute que les pliages du jour affiché : l'appli reste rapide et gratuite
// même après des années de pliages. Les relevés vont chercher la période demandée.
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
export const modeDemo = new URLSearchParams(location.search).has('demo')
  || !firebaseConfig.apiKey || firebaseConfig.apiKey === 'A_REMPLACER';

export const PRIX_DEFAUT = { prixSolo: 6, prixTandem: 12 };

// Liste de départ donnée par Maxime (catégorie URSSAF).
const DEPART = [
  { nom: 'Martin', solo: true, tandem: true },
  { nom: 'Antoine', solo: true, tandem: true },
  { nom: 'JB', solo: true, tandem: false },
  { nom: 'Franck', solo: true, tandem: true },
];
const nouvellePersonne = (p) => ({
  prenom: '', nomFamille: '', societe: '', siret: '', tel: '', email: '', adresse: '', notes: '',
  cat: 'urssaf', solo: false, tandem: false, actif: true, dernier: {}, cree: Date.now(), ...p,
});

export function demarrer(cb) {
  return modeDemo ? storeDemo(cb) : storeFirebase(cb);
}

/* ---------- Mode démo : tout reste sur l'appareil ---------- */
function storeDemo(cb) {
  const CLE = 'skymax-demo';
  let etat;
  try { etat = JSON.parse(localStorage.getItem(CLE)); } catch { etat = null; }
  if (!etat) etat = exempleDemo();
  const sauver = () => localStorage.setItem(CLE, JSON.stringify(etat));
  const ecouteursJour = new Set();
  const id = () => Math.random().toString(36).slice(2, 10);

  const diffuser = () => {
    sauver();
    cb.surPersonnes(Object.entries(etat.personnes).map(([i, p]) => ({ id: i, ...p })));
    cb.surReglages({ ...PRIX_DEFAUT, ...etat.reglages });
    for (const e of ecouteursJour) e.f(listeJour(e.jour));
  };
  const listeJour = (jour) => Object.entries(etat.pliages).filter(([, p]) => p.jour === jour).map(([i, p]) => ({ id: i, ...p }));
  const tous = () => Object.entries(etat.pliages).map(([i, p]) => ({ id: i, ...p }));

  cb.surUtilisateur({ displayName: 'Mode démo', email: '' });
  cb.surMode('demo');
  queueMicrotask(diffuser);

  return {
    connexion() {}, deconnexion() {},
    ecouterJour(jour, f) {
      const e = { jour, f };
      ecouteursJour.add(e);
      queueMicrotask(() => f(listeJour(jour)));
      return () => ecouteursJour.delete(e);
    },
    ajouterPliage(p) {
      etat.pliages[id()] = p;
      const pers = etat.personnes[p.personne];
      if (pers) pers.dernier = { ...pers.dernier, [p.type]: p.t };
      diffuser();
    },
    supprimerPliage(i) { delete etat.pliages[i]; diffuser(); },
    async pliagesEntre(debut, fin) { return tous().filter((p) => p.jour >= debut && p.jour <= fin); },
    async pliagesDe(personne) { return tous().filter((p) => p.personne === personne); },
    async enregistrerPersonne(i, champs) {
      const cle = i || id();
      etat.personnes[cle] = i ? { ...etat.personnes[i], ...champs } : nouvellePersonne(champs);
      diffuser();
      return cle;
    },
    async regler(champs) { etat.reglages = { ...etat.reglages, ...champs }; diffuser(); },
  };
}

// Données de démonstration : la liste de départ et quelques week-ends de pliages.
function exempleDemo() {
  const personnes = {};
  DEPART.forEach((p, k) => { personnes['p' + k] = nouvellePersonne(p); });
  personnes.p1.societe = 'Antoine Para Services';
  personnes.e1 = nouvellePersonne({ nom: 'Tom', cat: 'especes', solo: true, tel: '06 00 00 00 00' });
  const pliages = {};
  let n = 0;
  const auj = new Date();
  for (let semaine = 1; semaine <= 6; semaine++) {
    for (const decal of [0, 1]) {
      const d = new Date(auj);
      d.setDate(d.getDate() - ((d.getDay() + 1) % 7) - 7 * (semaine - 1) + decal);
      const jour = d.toLocaleDateString('sv-SE');
      let t = new Date(d.setHours(9, 30, 0, 0)).getTime();
      const nb = 10 + ((semaine * 7 + decal * 3) % 9);
      for (let i = 0; i < nb; i++) {
        t += (12 + ((i * 7 + semaine) % 15)) * 60000 + (i === 6 ? 75 * 60000 : 0);
        const qui = ['p0', 'p1', 'p2', 'p3', 'e1'][(i + semaine) % 5];
        const type = personnes[qui].tandem && i % 3 === 0 ? 'tandem' : 'solo';
        pliages['d' + n++] = { personne: qui, type, cat: personnes[qui].cat, jour, t, prix: type === 'solo' ? 6 : 12 };
        personnes[qui].dernier = { ...personnes[qui].dernier, [type]: t };
      }
    }
  }
  return { personnes, pliages, reglages: {} };
}

/* ---------- Firebase ---------- */
async function storeFirebase(cb) {
  const [appMod, fa, fs] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js'),
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const auth = fa.getAuth(app);
  const db = fs.initializeFirestore(app, {
    localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
  });
  const refDonnees = fs.doc(db, 'skymax', 'donnees');
  const colPersonnes = fs.collection(refDonnees, 'personnes');
  const colPliages = fs.collection(refDonnees, 'pliages');

  const erreur = (e) => {
    if (e?.code === 'permission-denied') {
      cb.surErreur("Firebase refuse l'accès : la règle « skymax » n'est pas encore collée dans la console.");
    } else {
      cb.surErreur('Problème de synchronisation : ' + (e?.message || e));
    }
  };
  const avecId = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  let abonnements = [];
  fa.getRedirectResult(auth).catch(erreur);
  fa.onAuthStateChanged(auth, (user) => {
    abonnements.forEach((f) => f());
    abonnements = [];
    cb.surUtilisateur(user);
    if (!user) return;
    cb.surMode('cloud');
    let premier = true;
    abonnements.push(fs.onSnapshot(colPersonnes, (snap) => {
      // Tout premier lancement : on crée la liste de départ.
      if (premier && !snap.metadata.fromCache && snap.empty) {
        premier = false;
        DEPART.forEach((p) => fs.addDoc(colPersonnes, nouvellePersonne(p)).catch(erreur));
        return;
      }
      if (!snap.metadata.fromCache) premier = false;
      cb.surPersonnes(avecId(snap));
    }, erreur));
    abonnements.push(fs.onSnapshot(refDonnees, (snap) => cb.surReglages({ ...PRIX_DEFAUT, ...(snap.data() || {}) }), erreur));
  });

  return {
    async connexion() {
      const f = new fa.GoogleAuthProvider();
      try {
        await fa.signInWithPopup(auth, f);
      } catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
          await fa.signInWithRedirect(auth, f);
        } else if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) {
          throw e;
        }
      }
    },
    deconnexion: () => fa.signOut(auth),
    ecouterJour(jour, f) {
      return fs.onSnapshot(fs.query(colPliages, fs.where('jour', '==', jour)), (snap) => f(avecId(snap)), erreur);
    },
    // Pas d'« await » : l'écriture part dans le cache local tout de suite, et vers
    // Firebase dès qu'il y a du réseau.
    ajouterPliage(p) {
      fs.addDoc(colPliages, p).catch(erreur);
      fs.updateDoc(fs.doc(colPersonnes, p.personne), { ['dernier.' + p.type]: p.t }).catch(erreur);
    },
    supprimerPliage(id) { fs.deleteDoc(fs.doc(colPliages, id)).catch(erreur); },
    async pliagesEntre(debut, fin) {
      return avecId(await fs.getDocs(fs.query(colPliages, fs.where('jour', '>=', debut), fs.where('jour', '<=', fin))));
    },
    async pliagesDe(personne) {
      return avecId(await fs.getDocs(fs.query(colPliages, fs.where('personne', '==', personne))));
    },
    async enregistrerPersonne(id, champs) {
      if (id) { fs.setDoc(fs.doc(colPersonnes, id), champs, { merge: true }).catch(erreur); return id; }
      const ref = fs.doc(colPersonnes);
      fs.setDoc(ref, nouvellePersonne(champs)).catch(erreur);
      return ref.id;
    },
    async regler(champs) { fs.setDoc(refDonnees, champs, { merge: true }).catch(erreur); },
  };
}
