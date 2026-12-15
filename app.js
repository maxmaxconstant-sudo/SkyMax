// Sky Max : comptage des pliages sur le tapis, fiches personnes, relevés sur PC.
import { demarrer, PRIX_DEFAUT } from './donnees.js';

const $ = (id) => document.getElementById(id);
const echapper = (t) => String(t ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Dates et montants ---------- */
const jourISO = (d = new Date()) => d.toLocaleDateString('sv-SE'); // AAAA-MM-JJ, heure locale
const versDate = (j) => new Date(j + 'T12:00:00');
const decaler = (j, n) => { const d = versDate(j); d.setDate(d.getDate() + n); return jourISO(d); };
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const dateLongue = (j) => majuscule(versDate(j).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' }));
const dateCourte = (j) => versDate(j).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
const dateHist = (j) => majuscule(versDate(j).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
const heure = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtEuros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const euros = (n) => fmtEuros.format(Math.round(n * 100) / 100);
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const TYPES = { solo: 'solo', tandem: 'tandem' };
const CATS = { urssaf: 'URSSAF', especes: 'Espèces' };

/* ---------- État ---------- */
let store = null;
let personnes = [];
let parId = {};
let reglages = { ...PRIX_DEFAUT };
let jour = jourISO();
let cat = 'urssaf';
let pliagesJour = [];
let desabonnerJour = null;
let ordres = {};          // ordre des tuiles, figé pendant la journée pour ne pas les faire bouger
let aFlasher = null;
let ficheId = null;
let vueActive = 'pliages';
let resoudreStore;
const storePret = new Promise((r) => { resoudreStore = r; });

/* ---------- Démarrage ---------- */
async function lancer() {
  try {
    store = await demarrer({
      surUtilisateur(user) {
        $('ecran-chargement').hidden = true;
        $('ecran-connexion').hidden = !!user;
        $('ecran-appli').hidden = !user;
        $('compte').textContent = user?.email ? `Connecté : ${user.email}` : '';
        if (user) storePret.then(() => changerJour(jourISO()));
      },
      surMode(m) {
        if (m === 'demo') montrerBandeau('Mode démo : les données restent sur cet appareil.');
      },
      surPersonnes(liste) {
        if (!personnes.length) ordres = {}; // premier chargement : on calcule l'ordre avec la vraie liste
        personnes = liste;
        parId = Object.fromEntries(liste.map((p) => [p.id, p]));
        rendreComptage();
        if (vueActive === 'personnes') rendrePersonnes();
      },
      surReglages(r) {
        reglages = r;
        $('prix-solo').textContent = euros(r.prixSolo);
        $('prix-tandem').textContent = euros(r.prixTandem);
        if (document.activeElement !== $('tarif-solo')) $('tarif-solo').value = r.prixSolo;
        if (document.activeElement !== $('tarif-tandem')) $('tarif-tandem').value = r.prixTandem;
      },
      surErreur(msg) {
        $('erreur-connexion').textContent = msg;
        montrerBandeau(msg, true);
      },
    });
    resoudreStore();
  } catch (e) {
    console.error(e);
    $('ecran-chargement').innerHTML = '<p class="erreur">Impossible de démarrer l\'appli. Vérifie ta connexion puis recharge la page.</p>';
  }
}

function montrerBandeau(texte, alerte = false) {
  const b = $('bandeau');
  b.textContent = texte;
  b.classList.toggle('alerte', alerte);
  b.hidden = false;
}

$('btn-connexion').addEventListener('click', async () => {
  $('erreur-connexion').textContent = '';
  try { await store.connexion(); } catch (e) { $('erreur-connexion').textContent = 'Connexion impossible : ' + (e.message || e); }
});
$('btn-deconnexion').addEventListener('click', () => store.deconnexion());

/* ---------- Navigation ---------- */
function aller(vue) {
  vueActive = vue;
  document.querySelectorAll('.vue').forEach((v) => { v.hidden = v.id !== 'vue-' + vue; });
  const onglet = vue === 'fiche' ? 'personnes' : vue;
  document.querySelectorAll('.barre-nav button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.aller === onglet)));
  if (vue === 'pliages') { ordres = {}; rendreComptage(); garderEcranAllume(); }
  if (vue === 'personnes') rendrePersonnes();
  if (vue === 'releves') calculerReleve();
  window.scrollTo(0, 0);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-aller]');
  if (b) aller(b.dataset.aller);
});

/* ---------- Écran toujours allumé pendant le comptage ---------- */
let verrouEcran = null;
async function garderEcranAllume() {
  if (!('wakeLock' in navigator) || vueActive !== 'pliages' || document.hidden || verrouEcran) return;
  try {
    verrouEcran = await navigator.wakeLock.request('screen');
    verrouEcran.addEventListener('release', () => { verrouEcran = null; });
  } catch { /* refusé (batterie faible…) : pas grave */ }
}
document.addEventListener('visibilitychange', garderEcranAllume);

/* ======================================================================
   Comptage du jour
   ====================================================================== */
function changerJour(j) {
  jour = j;
  ordres = {};
  pliagesJour = [];
  if (desabonnerJour) desabonnerJour();
  desabonnerJour = store.ecouterJour(jour, (liste) => { pliagesJour = liste; rendreComptage(); });
  const auj = jourISO();
  $('btn-date').textContent = dateLongue(jour);
  $('champ-date').value = jour;
  $('autre-jour').hidden = jour === auj;
  $('autre-jour-texte').textContent = `Tu comptes pour le ${versDate(jour).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.`;
  rendreComptage();
  garderEcranAllume();
}
$('btn-date').addEventListener('click', () => {
  const c = $('champ-date');
  if (c.showPicker) { try { c.showPicker(); return; } catch { /* repli ci-dessous */ } }
  c.focus(); c.click();
});
$('champ-date').addEventListener('change', (e) => { if (e.target.value) changerJour(e.target.value); });
$('btn-aujourdhui').addEventListener('click', () => changerJour(jourISO()));

// Au retour sur l'appli le lendemain, on repasse tout seul sur la bonne date.
let dernierJourVu = jourISO();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !store) return;
  const auj = jourISO();
  if (auj !== dernierJourVu && jour === dernierJourVu) changerJour(auj);
  dernierJourVu = auj;
});

document.querySelectorAll('.segment button').forEach((b) => b.addEventListener('click', () => {
  cat = b.dataset.cat;
  document.querySelectorAll('.segment button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  ordres = {};
  rendreComptage();
}));

// Personnes d'une colonne : les plus récemment pliées d'abord. L'ordre est calculé à l'ouverture
// (ou au changement de jour/catégorie) puis figé, pour que les tuiles ne bougent pas sous le doigt.
function colonne(type) {
  const eligibles = personnes.filter((p) => p.actif !== false && p.cat === cat && p[type]);
  const cle = cat + type;
  if (!ordres[cle]) {
    ordres[cle] = [...eligibles]
      .sort((a, b) => ((b.dernier || {})[type] || 0) - ((a.dernier || {})[type] || 0) || a.nom.localeCompare(b.nom, 'fr'))
      .map((p) => p.id);
  }
  const ids = new Set(eligibles.map((p) => p.id));
  const nouveaux = eligibles.filter((p) => !ordres[cle].includes(p.id)).map((p) => p.id);
  ordres[cle] = [...nouveaux, ...ordres[cle].filter((id) => ids.has(id))];
  return ordres[cle].map((id) => parId[id]);
}

function rendreComptage() {
  if (!store) return;
  const duJour = pliagesJour.filter((p) => p.cat === cat);
  const compte = {};
  for (const p of duJour) compte[p.type + p.personne] = (compte[p.type + p.personne] || 0) + 1;

  for (const type of Object.keys(TYPES)) {
    const liste = colonne(type);
    $('n-' + type).textContent = duJour.filter((p) => p.type === type).length;
    $('tuiles-' + type).innerHTML = liste.length
      ? liste.map((p) => {
        const n = compte[type + p.id] || 0;
        const cle = type + p.id;
        return `<button type="button" class="tuile${n ? ' compte' : ''}${aFlasher === cle ? ' flash' : ''}" data-pers="${p.id}" data-type="${type}"
          aria-label="Ajouter un pliage ${type} pour ${echapper(p.nom)} (${n} aujourd'hui)"><span>${echapper(p.nom)}</span><b>${n}</b></button>`;
      }).join('')
      : `<p class="vide-col">Personne pour l'instant.</p>`;
  }
  aFlasher = null;

  const montant = duJour.reduce((s, p) => s + (p.prix || 0), 0);
  $('totaux').innerHTML = `<b>${duJour.length}</b> pliage${duJour.length > 1 ? 's' : ''}<br>${euros(montant)}`;

  const dernier = [...duJour].sort((a, b) => b.t - a.t)[0];
  $('dernier').innerHTML = dernier
    ? `Dernier : <b>${echapper(parId[dernier.personne]?.nom || '?')}</b> (${dernier.type}) à ${heure(dernier.t)}`
    : 'Aucun pliage compté ce jour-là.';
  $('btn-annuler').hidden = !dernier;
}

document.querySelector('.colonnes').addEventListener('click', (e) => {
  const t = e.target.closest('.tuile');
  if (t) {
    const type = t.dataset.type;
    store.ajouterPliage({
      personne: t.dataset.pers, type, cat, jour, t: Date.now(),
      prix: type === 'solo' ? reglages.prixSolo : reglages.prixTandem,
    });
    aFlasher = type + t.dataset.pers;
    if (navigator.vibrate) navigator.vibrate(30);
    return;
  }
  const a = e.target.closest('[data-ajout]');
  if (a) ouvrirAjout(a.dataset.ajout);
});

/* ---------- Annuler le dernier pliage (avec confirmation) ---------- */
let aAnnuler = null;
$('btn-annuler').addEventListener('click', () => {
  aAnnuler = pliagesJour.filter((p) => p.cat === cat).sort((a, b) => b.t - a.t)[0];
  if (!aAnnuler) return;
  $('annuler-texte').innerHTML = `Le pliage <b>${aAnnuler.type}</b> de <b>${echapper(parId[aAnnuler.personne]?.nom || '?')}</b>, compté à ${heure(aAnnuler.t)}, va être retiré.`;
  $('dlg-annuler').showModal();
});
$('btn-garder').addEventListener('click', () => $('dlg-annuler').close());
$('btn-confirmer').addEventListener('click', () => {
  if (aAnnuler) store.supprimerPliage(aAnnuler.id);
  aAnnuler = null;
  $('dlg-annuler').close();
});

/* ---------- Ajouter une personne dans une colonne ---------- */
let typeAjout = 'solo';
function ouvrirAjout(type) {
  typeAjout = type;
  $('ajout-titre').textContent = `Ajouter en ${type} (${CATS[cat]})`;
  $('ajout-recherche').value = '';
  $('ajout-tel').value = '';
  rendreAjout();
  $('dlg-ajout').showModal();
  $('ajout-recherche').focus();
}
function rendreAjout() {
  const q = $('ajout-recherche').value.trim();
  const ql = q.toLowerCase();
  const candidats = personnes
    .filter((p) => p.actif !== false && p.cat === cat && !p[typeAjout])
    .filter((p) => !ql || p.nom.toLowerCase().includes(ql))
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  $('ajout-liste').innerHTML = candidats.map((p) =>
    `<li><button type="button" data-choisir="${p.id}">${echapper(p.nom)}<small>${p.solo ? 'déjà en solo' : p.tandem ? 'déjà en tandem' : ''}</small></button></li>`).join('');
  const existe = personnes.some((p) => p.cat === cat && p.nom.toLowerCase() === ql && p[typeAjout] && p.actif !== false);
  $('ajout-nouveau').hidden = !q || existe;
  $('btn-creer').textContent = `Créer « ${q} »`;
}
$('ajout-recherche').addEventListener('input', rendreAjout);
$('ajout-liste').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-choisir]');
  if (!b) return;
  const id = b.dataset.choisir;
  await store.enregistrerPersonne(id, { [typeAjout]: true });
  mettreEnTete(id);
  $('dlg-ajout').close();
});
$('btn-creer').addEventListener('click', async () => {
  const nom = $('ajout-recherche').value.trim();
  if (!nom) return;
  const id = await store.enregistrerPersonne(null, { nom, tel: $('ajout-tel').value.trim(), cat, [typeAjout]: true });
  mettreEnTete(id);
  $('dlg-ajout').close();
});
$('btn-fermer-ajout').addEventListener('click', () => $('dlg-ajout').close());
function mettreEnTete(id) {
  const cle = cat + typeAjout;
  if (ordres[cle]) ordres[cle] = [id, ...ordres[cle].filter((x) => x !== id)];
  rendreComptage();
}

/* ======================================================================
   Personnes et fiches
   ====================================================================== */
function rendrePersonnes() {
  const q = $('recherche-personnes').value.trim().toLowerCase();
  const f = $('filtre-cat').value;
  const liste = personnes
    .filter((p) => (f === 'archives' ? p.actif === false : p.actif !== false && (!f || p.cat === f)))
    .filter((p) => !q || [p.nom, p.prenom, p.nomFamille, p.societe, p.tel].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  $('liste-personnes').innerHTML = liste.length ? liste.map((p) => {
    const complet = [p.prenom, p.nomFamille].filter(Boolean).join(' ');
    const sous = [complet, p.societe, p.tel].filter(Boolean).join(' · ') || 'Fiche à compléter';
    return `<li><button type="button" data-fiche="${p.id}">
      <span class="nom">${echapper(p.nom)}</span>
      <span class="sous">${echapper(sous)}</span>
      <span class="etiq"><span class="cat-${p.cat}">${CATS[p.cat]}</span>${p.solo ? '<span>Solo</span>' : ''}${p.tandem ? '<span>Tandem</span>' : ''}</span>
    </button></li>`;
  }).join('') : '<li class="discret" style="padding:1rem 0">Aucune personne ne correspond.</li>';
}
$('recherche-personnes').addEventListener('input', rendrePersonnes);
$('filtre-cat').addEventListener('change', rendrePersonnes);
$('liste-personnes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fiche]');
  if (b) ouvrirFiche(b.dataset.fiche);
});
$('btn-nouvelle').addEventListener('click', () => ouvrirFiche(null));

const CHAMPS_TEXTE = ['nom', 'prenom', 'nomFamille', 'tel', 'email', 'societe', 'siret', 'adresse', 'notes'];
function ouvrirFiche(id) {
  ficheId = id;
  const p = id ? parId[id] : { cat: 'urssaf', solo: true, tandem: false, actif: true };
  const f = $('form-fiche');
  for (const c of CHAMPS_TEXTE) f.elements[c].value = p[c] || '';
  f.elements.cat.value = p.cat;
  f.elements.solo.checked = !!p.solo;
  f.elements.tandem.checked = !!p.tandem;
  $('erreur-fiche').textContent = '';
  $('titre-fiche').textContent = id ? p.nom : 'Nouvelle personne';
  $('btn-archiver').hidden = !id;
  $('btn-archiver').textContent = p.actif === false ? 'Remettre dans les listes' : 'Archiver (retirer des listes)';
  aller('fiche');
  rendreHistorique(id);
}
$('form-fiche').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const champs = {};
  for (const c of CHAMPS_TEXTE) champs[c] = f.elements[c].value.trim();
  champs.cat = f.elements.cat.value || 'urssaf';
  champs.solo = f.elements.solo.checked;
  champs.tandem = f.elements.tandem.checked;
  if (!champs.nom) { $('erreur-fiche').textContent = 'Le nom affiché sur le tapis est obligatoire.'; return; }
  if (champs.siret && champs.siret.replace(/\s/g, '').length !== 14) {
    $('erreur-fiche').textContent = 'Un SIRET compte 14 chiffres. Corrige-le ou laisse le champ vide.'; return;
  }
  ficheId = await store.enregistrerPersonne(ficheId, champs);
  aller('personnes');
});
$('btn-archiver').addEventListener('click', async () => {
  const p = parId[ficheId];
  if (!p) return;
  await store.enregistrerPersonne(ficheId, { actif: p.actif === false });
  aller('personnes');
});

async function rendreHistorique(id) {
  const h = $('historique');
  if (!id) { h.innerHTML = ''; return; }
  h.innerHTML = '<p class="discret">Chargement de l\'historique…</p>';
  let liste;
  try { liste = await store.pliagesDe(id); } catch { h.innerHTML = '<p class="erreur">Historique indisponible pour l\'instant.</p>'; return; }
  if (ficheId !== id) return;
  if (!liste.length) { h.innerHTML = '<h2>Historique</h2><p class="discret">Aucun pliage pour l\'instant.</p>'; return; }
  const annees = {};
  const jours = {};
  for (const p of liste) {
    const a = (annees[p.jour.slice(0, 4)] ||= { solo: 0, tandem: 0, euros: 0 });
    a[p.type]++; a.euros += p.prix || 0;
    const j = (jours[p.jour] ||= { solo: 0, tandem: 0 });
    j[p.type]++;
  }
  h.innerHTML = `<h2>Historique</h2>
    <div class="annees">${Object.entries(annees).sort((a, b) => b[0].localeCompare(a[0])).map(([an, a]) =>
      `<div class="annee"><span><b>${an}</b><br><span class="discret">${pluriel(a.solo, 'solo')} · ${pluriel(a.tandem, 'tandem')}</span></span><b>${euros(a.euros)}</b></div>`).join('')}</div>
    <ul class="jours-hist">${Object.entries(jours).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 60).map(([j, n]) =>
      `<li><span>${dateHist(j)}</span><span>${[n.solo ? pluriel(n.solo, 'solo') : '', n.tandem ? pluriel(n.tandem, 'tandem') : ''].filter(Boolean).join(' · ')}</span></li>`).join('')}</ul>`;
}

/* ======================================================================
   Relevés et statistiques
   ====================================================================== */
function periode(nom) {
  const auj = new Date();
  const a = auj.getFullYear();
  const m = auj.getMonth();
  const j = (y, mo, d) => jourISO(new Date(y, mo, d));
  switch (nom) {
    case 'mois': return [j(a, m, 1), j(a, m + 1, 0)];
    case 'mois-1': return [j(a, m - 1, 1), j(a, m, 0)];
    case 'annee': return [j(a, 0, 1), j(a, 11, 31)];
    case 'annee-1': return [j(a - 1, 0, 1), j(a - 1, 11, 31)];
    default: { // dernier week-end : le samedi le plus récent (aujourd'hui compris) et son dimanche
      const samedi = decaler(jourISO(), -((auj.getDay() + 1) % 7));
      return [samedi, decaler(samedi, 1)];
    }
  }
}
function choisirPeriode(nom) {
  const [d, f] = periode(nom);
  $('releve-debut').value = d;
  $('releve-fin').value = f;
  document.querySelectorAll('#presets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.periode === nom)));
  calculerReleve();
}
$('presets').addEventListener('click', (e) => {
  const b = e.target.closest('[data-periode]');
  if (b) choisirPeriode(b.dataset.periode);
});
for (const id of ['releve-debut', 'releve-fin']) {
  $(id).addEventListener('change', () => {
    document.querySelectorAll('#presets button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    calculerReleve();
  });
}
$('releve-cat').addEventListener('change', calculerReleve);

let dernierRecap = [];
let numeroCalcul = 0;
async function calculerReleve() {
  if (!$('releve-debut').value) { const [d, f] = periode('weekend'); $('releve-debut').value = d; $('releve-fin').value = f; }
  let debut = $('releve-debut').value;
  let fin = $('releve-fin').value || debut;
  if (fin < debut) [debut, fin] = [fin, debut];
  const n = ++numeroCalcul;
  $('periode-texte').textContent = debut === fin ? dateHist(debut) : `Du ${dateHist(debut)} au ${dateHist(fin)}`;
  let tous;
  try { tous = await store.pliagesEntre(debut, fin); } catch {
    $('recap').innerHTML = '<tr><td class="vide">Relevé indisponible pour l\'instant (réseau ou accès Firebase).</td></tr>';
    return;
  }
  if (n !== numeroCalcul) return;
  const c = $('releve-cat').value;
  rendreRecap(tous.filter((p) => c === 'tout' || p.cat === c));
  rendreRythme(tous, debut, fin);
}

function rendreRecap(liste) {
  const parPers = {};
  for (const p of liste) {
    const r = (parPers[p.personne] ||= { id: p.personne, solo: 0, tandem: 0, eSolo: 0, eTandem: 0 });
    r[p.type]++;
    if (p.type === 'solo') r.eSolo += p.prix || 0; else r.eTandem += p.prix || 0;
  }
  dernierRecap = Object.values(parPers).map((r) => {
    const p = parId[r.id];
    return { ...r, nom: p?.nom || 'Personne supprimée', societe: p?.societe || '', siret: p?.siret || '', total: r.eSolo + r.eTandem };
  }).sort((a, b) => b.total - a.total || a.nom.localeCompare(b.nom, 'fr'));

  const tete = '<thead><tr><th>Personne</th><th>Solos</th><th>Tandems</th><th>Montant solos</th><th>Montant tandems</th><th>Total</th></tr></thead>';
  if (!dernierRecap.length) {
    $('recap').innerHTML = tete + '<tbody><tr><td class="vide" colspan="6">Aucun pliage sur cette période.</td></tr></tbody>';
    return;
  }
  const s = (k) => dernierRecap.reduce((x, r) => x + r[k], 0);
  $('recap').innerHTML = tete + '<tbody>' + dernierRecap.map((r) => `<tr>
      <td>${echapper(r.nom)}${r.societe ? ` <small>(${echapper(r.societe)})</small>` : ''}</td>
      <td>${r.solo}</td><td>${r.tandem}</td><td>${euros(r.eSolo)}</td><td>${euros(r.eTandem)}</td><td class="total">${euros(r.total)}</td>
    </tr>`).join('') + `</tbody><tfoot><tr><td>Total</td><td>${s('solo')}</td><td>${s('tandem')}</td>
      <td>${euros(s('eSolo'))}</td><td>${euros(s('eTandem'))}</td><td class="total">${euros(s('total'))}</td></tr></tfoot>`;
}

$('btn-csv').addEventListener('click', () => {
  const num = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
  const cel = (x) => `"${String(x).replace(/"/g, '""')}"`;
  const lignes = [['Personne', 'Société', 'SIRET', 'Solos', 'Tandems', 'Montant solos (€)', 'Montant tandems (€)', 'Total (€)']];
  for (const r of dernierRecap) lignes.push([r.nom, r.societe, r.siret, r.solo, r.tandem, num(r.eSolo), num(r.eTandem), num(r.total)]);
  const s = (k) => dernierRecap.reduce((x, r) => x + r[k], 0);
  lignes.push(['Total', '', '', s('solo'), s('tandem'), num(s('eSolo')), num(s('eTandem')), num(s('total'))]);
  const texte = '﻿' + lignes.map((l) => l.map(cel).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texte], { type: 'text/csv;charset=utf-8' }));
  a.download = `skymax-${$('releve-cat').value}-${$('releve-debut').value}_${$('releve-fin').value}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Rythme : sur tous les pliages de la période (URSSAF et espèces), seulement ceux comptés
// le jour même. Une pause de plus d'une heure coupe la session.
const PAUSE = 60 * 60000;
function rendreRythme(liste, debut, fin) {
  const parJour = {};
  for (const p of liste) (parJour[p.jour] ||= []).push(p);
  const joursTravailles = Object.keys(parJour).sort();
  let actif = 0;
  const ecarts = [];
  const parHeure = {};
  for (const j of joursTravailles) {
    const ts = parJour[j].filter((p) => jourISO(new Date(p.t)) === j).map((p) => p.t).sort((a, b) => a - b);
    ts.forEach((t, i) => {
      const h = new Date(t).getHours();
      parHeure[h] = (parHeure[h] || 0) + 1;
      if (i && t - ts[i - 1] <= PAUSE) { actif += t - ts[i - 1]; ecarts.push(t - ts[i - 1]); }
    });
  }
  const total = liste.length;
  const meilleur = joursTravailles.reduce((m, j) => (parJour[j].length > (m ? parJour[m].length : 0) ? j : m), null);
  const rythme = actif ? ecarts.length / (actif / 3600000) : 0;
  const median = ecarts.length ? [...ecarts].sort((a, b) => a - b)[Math.floor(ecarts.length / 2)] / 60000 : 0;
  const nb = (x, d = 0) => x.toLocaleString('fr-FR', { maximumFractionDigits: d });
  $('chiffres').innerHTML = [
    ['Pliages', nb(total)],
    ['Jours travaillés', nb(joursTravailles.length)],
    ['Moyenne par jour', joursTravailles.length ? nb(total / joursTravailles.length, 1) : '–'],
    ['Rythme', rythme ? `${nb(rythme, 1)} <small>/ heure</small>` : '–'],
    ['Un pliage toutes les', median ? `${nb(median)} <small>min</small>` : '–'],
    ['Meilleur jour', meilleur ? `${parJour[meilleur].length} <small>${dateCourte(meilleur)}</small>` : '–'],
  ].map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('');

  // Par jour (par mois si la période dépasse deux mois)
  const parMois = (versDate(fin) - versDate(debut)) / 86400000 > 62;
  $('titre-g-jours').textContent = parMois ? 'Pliages par mois' : 'Pliages par jour travaillé';
  let series;
  if (parMois) {
    const m = {};
    for (const p of liste) m[p.jour.slice(0, 7)] = (m[p.jour.slice(0, 7)] || 0) + 1;
    series = Object.keys(m).sort().map((k) => [versDate(k + '-15').toLocaleDateString('fr-FR', { month: 'short' }), m[k], k]);
  } else {
    series = joursTravailles.map((j) => [dateCourte(j), parJour[j].length, dateHist(j)]);
  }
  barres('g-jours', series);
  const heures = Object.keys(parHeure).map(Number);
  const hs = [];
  if (heures.length) for (let h = Math.min(...heures); h <= Math.max(...heures); h++) hs.push([`${h}h`, parHeure[h] || 0, `De ${h}h à ${h + 1}h`]);
  barres('g-heures', hs);
}

function barres(id, series) {
  const el = $(id);
  if (!series.length) { el.innerHTML = '<p class="discret petit" style="align-self:center">Pas de données sur cette période.</p>'; return; }
  const max = Math.max(...series.map((s) => s[1]), 1);
  el.innerHTML = series.map(([lib, v, titre]) =>
    `<div class="barre" title="${echapper(titre)} : ${pluriel(v, 'pliage')}"><div class="col"><span class="val">${v || ''}</span><i style="height:${(v / max) * 85}%"></i></div><span class="lib">${echapper(lib)}</span></div>`).join('');
}

/* ---------- Tarifs ---------- */
for (const [id, cle] of [['tarif-solo', 'prixSolo'], ['tarif-tandem', 'prixTandem']]) {
  $(id).addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v) && v >= 0) store.regler({ [cle]: v });
  });
}

/* ---------- Hors réseau ---------- */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

lancer();
