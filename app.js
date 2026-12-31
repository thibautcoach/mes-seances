'use strict';
// Application du client. Chaque appui est gardé sur le téléphone d'abord, puis envoyé à la base (app-v2/base/Code.gs).
const BASE = 'https://script.google.com/macros/s/AKfycbzvkwSEhvHwSjvILaJMgTTa5_eplXuKrx8wVjsig5HkLXkAUPP5cQOztO7mptyfRmP_GQ/exec';

/* ---------- Mémoire du téléphone ---------- */
const PRE = 'seances-v2:';
let pleine = false; // le téléphone refuse d'enregistrer
const lire = k => { try { return JSON.parse(localStorage.getItem(PRE + k)); } catch { return null; } };
const ecrire = (k, v) => { try { localStorage.setItem(PRE + k, JSON.stringify(v)); pleine = false; } catch { pleine = true; } };

// Le code secret arrive dans le lien, après #code=. Cette partie d'une adresse n'est jamais envoyée au site.
const dansLien = new URLSearchParams(location.hash.slice(1)).get('code');
if (dansLien && /^[0-9a-f]{64}$/.test(dansLien)) ecrire('code', dansLien);
if (location.hash) history.replaceState(null, '', location.pathname);
const CODE = lire('code'), MOI = (CODE || '').slice(0, 12) + ':';

// D : le programme et les résultats reçus. LOC : les séances sur ce téléphone. FINS : les semaines terminées à la main.
let D, LOC, FINS;
function charger() {
  D = lire(MOI + 'programme'); FINS = lire(MOI + 'fins') || {}; LOC = new Map();
  const debut = PRE + MOI + 's:';
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(debut)) { const s = lire(k.slice(PRE.length)); if (s) LOC.set(s.semaine_id + '|' + s.seance_id, s); } }
}
const garder = s => { const k = s.semaine_id + '|' + s.seance_id; LOC.set(k, s); ecrire(MOI + 's:' + k, s); };

/* ---------- Lecture du programme ---------- */
const active = (l, n) => l.sem_debut <= n && (l.sem_fin === null || l.sem_fin >= n);
const ordre = (a, b) => a.ordre - b.ordre;
const ligne = (table, id) => D[table].find(l => l.id === id);
const blocs = () => D ? D.bloc.slice().sort((a, b) => a.numero - b.numero) : [];
const semaines = b => D.semaine.filter(s => s.bloc_id === b.id).sort((a, c) => a.numero - c.numero);
const semaine = (b, n) => semaines(b).find(s => s.numero === n);
// Une séance ou un exercice retiré par le coach reste visible s'il a été fait : ce qui est fait reste fait
const faites = (seance, n) => { const w = D.semaine.find(s => s.bloc_id === seance.bloc_id && s.numero === n), s = w && LOC.get(w.id + '|' + seance.id); return s && cochees(s) ? s : null; };
const seances = (b, n) => D.seance.filter(s => s.bloc_id === b.id && (active(s, n) || faites(s, n))).sort((x, y) => active(y, n) - active(x, n) || ordre(x, y)).map((s, i) => ({ ...s, lettre: String.fromCharCode(65 + i) }));
const actifs = (seance, n) => D.exercice_prevu.filter(p => p.seance_id === seance.id && active(p, n)).sort(ordre);
function prevus(seance, n) {
  const A = actifs(seance, n), s = faites(seance, n); if (!s) return A;
  const vus = new Set(Object.keys(s.cases).map(k => k.split('|')[0])), faits = new Set(Object.entries(s.cases).filter(([, z]) => z.ok).map(([k]) => k.split('|')[0]));
  const plus = D.exercice_prevu.filter(p => p.seance_id === seance.id && !active(p, n) && faits.has(p.id));
  if (!plus.length) return A;
  return [...A.filter(p => (!s.validee_le || vus.has(p.id)) && !plus.some(q => q.exercice_id === p.exercice_id && q.unite === p.unite)), ...plus].sort(ordre);
}
const exercice = p => ligne('exercice', p.exercice_id) || { nom: p.exercice_id, type_charge: 'total', pas_kg: 2.5 };
const faiteEn = (sem, seance) => LOC.get(sem.id + '|' + seance.id);
const faite = (sem, seance) => !!faiteEn(sem, seance)?.validee_le;
const cochees = s => s ? Object.values(s.cases).filter(z => z.ok).length : 0;
const finie = sem => { const b = ligne('bloc', sem.bloc_id), S = seances(b, sem.numero); return !!(sem.terminee_le || FINS[sem.id] || (S.length && S.every(s => faite(sem, s)))); };
const enCours = b => semaines(b).find(s => !finie(s)) || null;
const blocActuel = () => blocs().find(enCours) || blocs().at(-1) || null;

/* ---------- Séances sur le téléphone ---------- */
const cle = (p, i) => p.id + '|' + (i + 1);
const uid = () => crypto.randomUUID();
const suivantDe = ancien => new Date(Math.max(Date.now(), (Date.parse(ancien) || 0) + 1)).toISOString(); // jamais plus ancien que la version précédente

/** Toutes les séances validées avant une date, avec les séries faites sur un exercice. */
function passe(p, avant, sauf) {
  const L = [];
  LOC.forEach(s => {
    if (s === sauf || !s.validee_le || s.validee_le >= avant) return;
    const parPrevu = {};
    Object.entries(s.cases).forEach(([k, z]) => { const [id, n] = k.split('|'); if (z.ok) (parPrevu[id] ??= [])[n - 1] = z; });
    Object.entries(parPrevu).forEach(([id, S]) => { const q = ligne('exercice_prevu', id); if (q && q.exercice_id === p.exercice_id && q.unite === p.unite) L.push({ s, S, le: s.validee_le }); });
  });
  return L.sort((a, b) => a.le < b.le ? -1 : 1);
}
/** La dernière fois : la même séance si possible, sinon la dernière séance qui contient cet exercice. */
function derniereFois(p, s) {
  const L = passe(p, s.validee_le || '9', s);
  return (L.filter(x => x.s.seance_id === s.seance_id).at(-1) || L.at(-1))?.S || null;
}
function ouvrirSeance(sem, seance) {
  const s = (e.corr && e.brouillon) || faiteEn(sem, seance) || { id: uid(), semaine_id: sem.id, seance_id: seance.id, validee_le: null, modifie_le: null, note: '', cases: {}, aEnvoyer: false, connue: false };
  prevus(seance, sem.numero).forEach(p => {
    const h = derniereFois(p, s), lest = exercice(p).type_charge === 'lest';
    for (let i = 0; i < p.series; i++) {
      const d = h && (h[i] || h.filter(Boolean).at(-1));
      const z = s.cases[cle(p, i)] ??= { id: uid(), kg: null, rep: null, ok: false, le: null };
      if (!z.ok && !z.touche) { z.kg = d ? d.kg : lest ? 0 : null; z.rep = d ? d.rep : null; } // proposées tant que le client n'y a pas touché
    }
  });
  if (s !== e.brouillon) garder(s);
  return s;
}
function modifier(s) {
  if (s === e.brouillon) { s.change = true; return; } // une correction n'est gardée qu'une fois enregistrée
  s.modifie_le = suivantDe(s.modifie_le);
  s.aEnvoyer = s.aEnvoyer || s.connue || cochees(s) > 0; // ouvrir une séance sans rien valider n'envoie rien
  delete s.refus;
  garder(s);
  if (s.aEnvoyer) planifier(15000);
}

/* ---------- Échanges avec la base ---------- */
let occupe = false, encore = false, horsLigne = false, refuse = '', minuterie = 0, essais = 0, vuLe = 0;
class Coupure extends Error {}
async function appel(d) {
  let r;
  try { r = await (await fetch(BASE, { method: 'POST', body: JSON.stringify({ code: CODE, ...d }), signal: AbortSignal.timeout(45000) })).json(); }
  catch { throw new Coupure(); }
  if (!r.ok && r.reessayer) throw new Coupure();
  return r;
}
const envoi = s => ({ action: 'enregistrer', id: s.id, semaine_id: s.semaine_id, seance_id: s.seance_id, validee_le: s.validee_le, modifie_le: s.modifie_le, note: s.note || (s.noteTouchee ? null : undefined), retirees: s.retirees || [],
  series: Object.entries(s.cases).filter(([, z]) => z.ok).map(([k, z]) => { const [p, n] = k.split('|'); return { id: z.id, exercice_prevu_id: p, numero: +n, charge_kg: z.kg, repetitions: z.rep, saisie_le: z.le }; }) });
const place = id => { const w = ligne('semaine', id), b = w && ligne('bloc', w.bloc_id); return b ? b.numero * 100 + w.numero : 1e9; };
/** Ce qui attend, dans l'ordre que la base accepte : semaine par semaine, les séances puis la fin de semaine. */
function file() {
  const A = [];
  LOC.forEach(s => { if (s.aEnvoyer && !s.refus && !(s.validee_le && !cochees(s))) A.push({ s, n: place(s.semaine_id), t: s.modifie_le }); });
  Object.entries(FINS).forEach(([id, f]) => { if (!f.envoyee && !f.refus) A.push({ f, id, n: place(id), t: '9' }); });
  return A.sort((a, b) => a.n - b.n || (a.t < b.t ? -1 : 1));
}
/** Des séances existent dans une semaine : les semaines d'avant sont finies ici, la base doit l'apprendre. */
function finirAvant(semId) {
  const w = ligne('semaine', semId); if (!w) return false;
  const L = semaines(ligne('bloc', w.bloc_id)).filter(x => x.numero < w.numero);
  L.forEach(x => FINS[x.id] = { le: FINS[x.id]?.le || x.terminee_le || derniereDate(x.id), envoyee: false });
  ecrire(MOI + 'fins', FINS); return L.length > 0;
}
const derniereDate = semId => [...LOC.values()].filter(s => s.semaine_id === semId).map(s => s.modifie_le || '').sort().at(-1) || new Date().toISOString();
const FERMEE = 'Cette semaine n’est pas encore ouverte.';
const enAttente = () => [...LOC.values()].some(s => s.aEnvoyer) || Object.values(FINS).some(f => !f.envoyee);
function planifier(ms) { clearTimeout(minuterie); minuterie = setTimeout(synchroniser, ms); }

async function synchroniser() {
  if (!CODE) return;
  if (occupe) { encore = true; return; }
  occupe = true; clearTimeout(minuterie);
  const debloques = new Set(); // une seule tentative par semaine et par passage
  const debloquer = (r, sem) => r.erreur === FERMEE && !debloques.has(sem) && debloques.add(sem) && finirAvant(sem);
  try {
    let q;
    while ((q = file()[0])) {
      if (q.s) {
        const d = envoi(q.s), r = await appel(d), s = LOC.get(q.s.semaine_id + '|' + q.s.seance_id);
        if (r.ok) { s.connue = true; if (s.modifie_le === d.modifie_le) { s.aEnvoyer = false; delete s.retirees; delete s.noteTouchee; if (r.fusion) vuLe = 0; } }
        else if (r.erreur === 'Accès refusé.') { refuse = r.erreur; break; }
        else if (!debloquer(r, s.semaine_id)) s.refus = r.erreur;
        garder(s);
      } else {
        const r = await appel({ action: 'terminer_semaine', semaine_id: q.id, terminee_le: q.f.le });
        if (r.ok) FINS[q.id].envoyee = true; else if (r.erreur === 'Accès refusé.') { refuse = r.erreur; break; } else if (!debloquer(r, q.id)) FINS[q.id].refus = r.erreur;
        ecrire(MOI + 'fins', FINS);
      }
    }
    const refus = [...LOC.values()].some(s => s.refus);
    if (!D || refus || Date.now() - vuLe > 300000) {
      const r = await appel({ action: 'programme' });
      if (r.ok) { refuse = ''; vuLe = Date.now(); recevoir(r); } else refuse = r.erreur;
    }
    horsLigne = false; essais = 0;
  } catch (err) {
    if (!(err instanceof Coupure)) throw err;
    horsLigne = true;
    if (enAttente() || !D) planifier(Math.min(300000, 15000 * 2 ** essais++));
  } finally {
    occupe = false;
    if (encore) { encore = false; planifier(500); }
    actualiser();
  }
}

/** Range la réponse de la base. Une séance modifiée ici plus récemment garde la version du téléphone. */
function recevoir(r) {
  delete r.ok; D = r; ecrire(MOI + 'programme', D);
  D.seance_realisee.forEach(r => {
    const ici = LOC.get(r.semaine_id + '|' + r.seance_id);
    if (ici && (ici.aEnvoyer || (ici.modifie_le && ici.modifie_le >= r.modifie_le))) { /* ce qui attend ici sera réuni par la base */ if (!ici.connue) { ici.connue = true; garder(ici); } return; }
    const cases = {};
    D.serie_realisee.filter(z => z.seance_realisee_id === r.id).forEach(z => cases[z.exercice_prevu_id + '|' + z.numero] = { id: z.id, kg: z.charge_kg, rep: z.repetitions, ok: true, le: z.saisie_le });
    garder({ id: r.id, semaine_id: r.semaine_id, seance_id: r.seance_id, validee_le: r.validee_le, modifie_le: r.modifie_le, note: r.note || '', cases, aEnvoyer: false, connue: true });
  });
  // Le coach a changé le programme pendant que le client saisissait sans réseau : ses séries suivent le même exercice
  LOC.forEach(s => {
    if (!s.aEnvoyer || s.validee_le) return;
    const w = ligne('semaine', s.semaine_id), seance = ligne('seance', s.seance_id);
    if (!w || !seance) return;
    const P = actifs(seance, w.numero); let bouge = false;
    Object.entries(s.cases).forEach(([k, z]) => {
      const [id, n] = k.split('|'), ancien = ligne('exercice_prevu', id);
      if (P.some(p => p.id === id)) return;
      const p = P.find(p => ancien && p.exercice_id === ancien.exercice_id && p.unite === ancien.unite), vers = p && p.id + '|' + n;
      if (!p || s.cases[vers]?.ok || Object.entries(s.cases).some(([c, y]) => y.ok && c.startsWith(id + '|') && +c.split('|')[1] > p.series)) return;
      s.cases[vers] = z; delete s.cases[k]; bouge = true;
    });
    if (bouge) { delete s.refus; garder(s); planifier(500); }
  });
  // Images du programme gardées pour la salle
  if (navigator.serviceWorker?.controller) D.exercice.filter(x => VIGNETTES.includes(x.id)).forEach(x => [1, 2].forEach(i => fetch(image(x.id, i)).catch(() => {})));
}
const image = (id, i) => `vignettes/${id}-${i}.webp`;

/* ---------- Affichage ---------- */
const app = document.querySelector('.app');
const fr = n => String(n).replace('.', ','), mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
const pl = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const COCHE = ic('M5 12.5l4.5 4.5L19 7.5'), PLUS = ic('M12 5v14M5 12h14'), MOINS = ic('M5 12h14'), BAS = ic('M6 9l6 6 6-6');
const longueur = t => Math.max(2.3, t.replace(/[.,]/, '').length + (/[.,]/.test(t) ? .45 : 0)); // largeur d'un nombre, en chiffres
const type = p => exercice(p).type_charge;
// Pas des boutons − et + : 1,25 kg partout, sauf les haltères, qui gardent le pas noté dans la base (1 kg)
const pasKg = p => type(p) === 'par_haltere' ? exercice(p).pas_kg || 1 : 1.25;
const mesure = (p, n) => p.unite === 'secondes' ? n + ' s' : n;
const fois = p => `${pl(p.series, 'série')} de ${p.rep_min}${p.rep_max > p.rep_min ? ' à ' + p.rep_max : ''}${p.unite === 'secondes' ? ' s' : ''}`;
const duree = s => s < 60 ? s + ' s' : Math.floor(s / 60) + ' min' + (s % 60 ? ' ' + s % 60 : '');
const effort = p => p.unite === 'secondes' ? (p.rir ? 'Garde quelques secondes en réserve' : 'Tiens jusqu’au bout') : p.rir ? `Garde ${pl(p.rir, 'répétition')} en réserve` : 'Va jusqu’à la dernière propre';
const serie = (p, z) => type(p) === 'lest' ? (z.kg ? `+${fr(z.kg)} kg × ${mesure(p, z.rep)}` : p.unite === 'secondes' ? z.rep + ' s' : z.rep + ' rép.') : `${fr(z.kg)} kg × ${mesure(p, z.rep)}`;
const nomCharge = p => ({ par_haltere: 'Charge par haltère', lest: 'Poids ajouté', assistance: 'Aide de la machine' }[type(p)] || (/barre/i.test(exercice(p).nom) && !/poulie/i.test(exercice(p).nom) ? 'Charge, barre comprise' : 'Charge'));
const nomRep = p => p.unite === 'secondes' ? 'Secondes' : 'Répétitions';

// Records : calculés à chaque affichage, jamais enregistrés
const plusLourd = (p, a, b) => type(p) === 'assistance' ? a < b : a > b;
const mieux = p => (a, b) => !a || plusLourd(p, b.kg, a.kg) || (b.kg === a.kg && b.rep > a.rep) ? b : a;
const meilleure = (p, S) => S.filter(z => z && z.ok).reduce(mieux(p), null);
const VIDE = Object.freeze({ kg: null, rep: null, ok: false });
const series = (s, p) => Array.from({ length: p.series }, (_, i) => s.cases[cle(p, i)] || VIDE);
function records(s, p) {
  const w = ligne('semaine', s.semaine_id), S = series(s, p);
  if (w.numero === 1 && ligne('bloc', w.bloc_id).numero === 1) return S.map(() => false);
  let m = passe(p, s.validee_le || '9', s).flatMap(x => x.S.filter(Boolean)).reduce(mieux(p), null);
  if (!m) return S.map(() => false);
  return S.map(z => { if (!z?.ok) return false; const r = (plusLourd(p, z.kg, m.kg) && z.rep >= p.rep_min) || (z.kg === m.kg && z.rep > m.rep); m = mieux(p)(m, z); return r; });
}

let e = { page: 'seance', n: null, bloc: null, seance: null, corr: false, brouillon: null, x: 0, i: 0, champ: 'kg', corrige: false, repos: null, feuille: null, avis: '', exo: null, echauf: false, manque: '' };
const bloc = () => ligne('bloc', e.bloc);
const sem = () => semaine(bloc(), e.n);
const seance = () => seances(bloc(), e.n).find(s => s.id === e.seance);
const etat = () => (e.corr && e.brouillon) || LOC.get(sem().id + '|' + e.seance) || { semaine_id: sem().id, seance_id: e.seance, validee_le: null, note: '', cases: {} };
const liste = () => prevus(seance(), e.n);
const prevu = () => liste()[e.x];
const prochaine = () => series(etat(), prevu()).findIndex(z => !z.ok);
const dernier = () => e.x === liste().length - 1;
const correction = () => !!etat().validee_le;
const ouverte = () => enCours(bloc())?.numero || Infinity; // numéro de la semaine en cours ; Infinity : bloc terminé
const enDirect = () => e.n === ouverte() && !correction();
// Un bloc se corrige jusqu'au début du suivant
const corrigeable = () => { const b = bloc(), w = new Set(blocs().filter(x => x.numero > b.numero).flatMap(semaines).map(x => x.id)); return e.n <= ouverte() && ![...LOC.values()].some(s => w.has(s.semaine_id) && cochees(s)); };
const modifiable = () => enDirect() || (e.corr && corrigeable());
function abandonner() {
  if (e.brouillon?.change) e.avis = 'Correction annulée : ta séance n’a pas changé.';
  e.corr = false; e.brouillon = null;
}
const HEURES = 3600000, dernierLe = s => Object.values(s.cases).filter(z => z.ok).map(z => z.le).sort().at(-1);
/** La date de validation est celle de l'entraînement, même si le client valide bien plus tard. */
function dater(s) { const d = dernierLe(s); s.validee_le = d && Date.now() - Date.parse(d) > 3 * HEURES ? d : suivantDe(s.modifie_le); }
function marquerFinie(w) { if (!FINS[w.id] && !w.terminee_le && finie(w)) { FINS[w.id] = { le: suivantDe(derniereDate(w.id)), envoyee: false }; ecrire(MOI + 'fins', FINS); } }
/** Toutes les séries cochées, « Valider » oublié : la séance se valide seule après 3 heures. */
function validerOubliees() {
  if (!D) return;
  LOC.forEach(s => {
    const w = ligne('semaine', s.semaine_id), q = ligne('seance', s.seance_id); if (!w || !q || s.validee_le || !cochees(s)) return;
    if (Date.now() - Date.parse(dernierLe(s)) < 3 * HEURES || prevus(q, w.numero).some(p => series(s, p).some(z => !z.ok))) return;
    const l = seances(ligne('bloc', w.bloc_id), w.numero).find(x => x.id === q.id).lettre;
    dater(s); modifier(s); marquerFinie(w); e.seance = null;
    e.avis = `Séance ${l} validée automatiquement : toutes tes séries étaient cochées.`;
  });
}
const lundi = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); };
const jours = () => { const L = [...LOC.values()].map(s => s.validee_le).filter(Boolean).sort().at(-1); return L ? (Date.now() - Date.parse(L)) / 864e5 : 0; };
/** Semaine commencée, puis passée, avec des séances manquantes : le client choisit. */
function manquantes() {
  if (!enDirect() || cochees(etat())) return null;
  const S = seances(bloc(), e.n), M = S.filter(s => !faite(sem(), s)), d = S.map(s => faiteEn(sem(), s)?.validee_le).filter(Boolean).sort().at(-1);
  return d && lundi(d) < lundi(Date.now()) && lire(MOI + 'rattrape') !== sem().id + lundi(Date.now()) ? M : null;
}
/** Une charge ou un nombre de répétitions qui ressemble à une faute de frappe. */
function douteux(p, z, S) {
  const refs = [...(derniereFois(p, etat()) || []), ...S.filter(y => y !== z)].filter(y => y?.ok).map(y => y.kg), ref = Math.max(0, ...refs), t = type(p);
  if (!z.kg && (t === 'total' || t === 'par_haltere')) return `0 kg`;
  if (ref ? z.kg > ref * 1.6 && z.kg - ref > 10 : z.kg > { total: 400, par_haltere: 60, lest: 100, assistance: 150 }[t]) return `${fr(z.kg)} kg`;
  return p.unite === 'reps' && z.rep > Math.max(30, p.rep_max * 3) ? `${z.rep} répétitions` : '';
}
/** Affiche une séance. Regarder une semaine à venir ou une séance faite ne crée et ne change rien. */
function choisir(n, id) {
  abandonner();
  const S = seances(bloc(), n), s = S.find(x => x.id === id) || S.find(x => !faite(semaine(bloc(), n), x)) || S[0];
  Object.assign(e, { page: 'seance', n, seance: s.id, corr: false, repos: null, x: 0 });
  preparer();
}
function preparer() {
  if (modifiable()) { ouvrirSeance(sem(), seance()); e.x = Math.max(0, liste().findIndex(p => series(etat(), p).some(z => !z.ok))); }
  placer();
}
/** La prochaine séance à faire, ou le bilan si le bloc est terminé. */
function maintenant() {
  const b = blocActuel(), c = enCours(b); e.bloc = b.id;
  choisir(c ? c.numero : semaines(b).length);
  if (!c) e.page = 'bilan';
}
/** Remet l'affichage sur quelque chose qui existe encore dans le programme. */
function cadrer() {
  if (!e.bloc || !bloc() || !e.seance || !sem()) maintenant();
  else if (!seance() || !liste().length) { choisir(e.n); e.avis = 'Ton coach a modifié cette semaine.'; }
  if (modifiable()) ouvrirSeance(sem(), seance());
  if (e.page === 'fin' && !modifiable()) e.page = 'seance';
  e.x = Math.min(e.x, liste().length - 1); e.i = Math.min(e.i, prevu().series - 1);
}

function envoiHtml() {
  const L = [...LOC.values()], attend = enAttente(), bloque = L.some(s => s.refus);
  if (pleine) return '<p class="avis etat">Ton téléphone n’a plus de place : tes séries ne sont plus gardées. Libère de l’espace, puis rouvre l’application.</p>';
  if (refuse) return '<p class="avis etat">Ton lien n’est plus reconnu. Tes séries restent sur ce téléphone. Demande un nouveau lien à ton coach.</p>';
  if (bloque) return '<p class="avis etat">Une séance n’a pas pu être envoyée. Elle reste sur ce téléphone. Préviens ton coach.</p>';
  if (horsLigne && attend) return '<p class="envoi etat">Pas de réseau. Tes séries restent sur ton téléphone et partiront au retour du réseau.</p>';
  if (attend) return '<p class="envoi">Envoi à ton coach en cours.</p>';
  return L.some(s => s.connue) ? '<p class="envoi">Tout est envoyé à ton coach.</p>' : '';
}
const avisHtml = () => e.avis ? `<p class="avis">${esc(e.avis)}</p>` : '';
const onglets = p => `<nav class="onglets" aria-label="Menu"><button data-a="seances" ${p === 'seances' ? 'aria-current="page"' : ''}>Séances</button><button data-a="progres" ${p === 'progres' ? 'aria-current="page"' : ''}>Progression</button></nav>`;
function barres(b) {
  const W = semaines(b), part = w => { if (finie(w)) return 100; const S = seances(b, w.numero); return S.length ? S.filter(s => faite(w, s)).length / S.length * 100 : 0; };
  return `<div class="semaines" role="img" aria-label="${pl(W.filter(finie).length, 'semaine')} sur ${W.length} terminée${W.filter(finie).length > 1 ? 's' : ''}">${W.map(w => `<i style="--part:${part(w)}%"></i>`).join('')}</div>`;
}

/** En haut de l'écran : toutes les semaines, puis les séances de la semaine affichée. */
function rangees() {
  const b = bloc(), o = ouverte(), w = sem();
  const puce = (attr, choisi, nom, mot, fait) => `<button class="puce ${fait ? 'faite' : ''}" ${attr} ${choisi ? 'aria-current="true"' : ''}><b>${nom}</b><small>${mot}</small></button>`;
  const motS = s => { const f = faiteEn(w, s), n = cochees(f), tot = prevus(s, e.n).reduce((a, p) => a + p.series, 0); return faite(w, s) ? 'faite' : e.n > o ? 'à venir' : n ? `${n} / ${tot}` : e.n < o ? 'non faite' : 'à faire'; };
  return `<nav class="rangee" aria-label="Semaines">${semaines(b).map(s => puce(`data-a="semaine" data-n="${s.numero}" aria-label="Semaine ${s.numero}, ${s.numero < o ? 'finie' : s.numero === o ? 'en cours' : 'à venir'}"`, s.numero === e.n, 'S' + s.numero, s.numero < o ? 'finie' : s.numero === o ? 'en cours' : 'à venir', s.numero < o)).join('')}</nav>
    <nav class="rangee" aria-label="Séances de la semaine ${e.n}">${seances(b, e.n).map(s => puce(`data-a="seance" data-s="${s.id}"`, s.id === e.seance, 'Séance ' + s.lettre, motS(s), faite(w, s))).join('')}</nav>`;
}
/** Le bas de l'écran quand on regarde sans saisir. */
function dockLecture() {
  const o = ouverte(), l = seance().lettre, c = o < Infinity && semaine(bloc(), o), s = c && seances(bloc(), o).find(x => !faite(c, x));
  const corriger = corrigeable() ? `<div class="nav"><button data-a="corriger">${correction() ? 'Corriger' : 'Remplir'} la séance ${l}</button></div>` : '';
  if (!c) return `<p>Ce bloc est terminé.</p><button class="principal" data-a="bilan">Voir le bilan</button>${corriger}`;
  const aller = `<button class="principal" data-a="maintenant">${e.n === o ? `Aller à la séance ${s.lettre}` : `Aller à la semaine ${o}, séance ${s.lettre}`}</button>`;
  if (e.n > o) return `<p class="doux">La semaine ${e.n} s’ouvrira quand la semaine ${e.n - 1} sera finie.</p>${aller}`;
  return `<p>${correction() ? `Séance ${l} faite` : `Séance ${l} non validée`}</p>${aller}${corriger}`;
}

const PAGES = {
  attente() {
    const [t, p, b] = !CODE ? ['Ouvre le lien de ton coach', 'Tes séances apparaissent quand tu ouvres le lien personnel qu’il t’a envoyé.', '']
      : refuse ? ['Lien non reconnu', 'Demande un nouveau lien à ton coach.', 'Réessayer']
      : horsLigne ? ['Pas de réseau', 'La première ouverture a besoin d’internet. Ensuite, l’application marche sans réseau.', 'Réessayer']
      : D ? ['Ton programme arrive', 'Il apparaîtra ici dès que ton coach l’aura publié.', 'Actualiser'] : ['Chargement de tes séances', 'Quelques secondes.', ''];
    const coller = !CODE || refuse ? `<label for="collage">Ou colle ce lien ici</label><input id="collage" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…">${e.manque ? `<p>${e.manque}</p>` : ''}<button class="${CODE ? 'second' : 'principal'}" data-a="coller">Ouvrir mes séances</button>` : '';
    return `<div class="ecran"><div class="attente"><h1>${t}</h1><p class="doux">${p}</p>${coller}${b ? `<button class="principal" data-a="charger">${b}</button>` : ''}</div></div>`;
  },
  seance() {
    const p = prevu(), s = etat(), S = series(s, p), h = derniereFois(p, s), cor = correction(), mod = modifiable(), avenir = e.n > ouverte(), fini = prochaine() < 0 && !e.corrige && !cor, R = records(s, p), L = liste();
    const tous = L.flatMap(q => series(s, q)), faites = tous.filter(z => z.ok).length, complet = faites === tous.length;
    const kg = e.champ === 'kg', v = S[e.i][e.champ], t = v === null ? '' : fr(v), lg = longueur(t), nom = kg ? nomCharge(p) : nomRep(p);
    const finir = cor ? 'Voir le résumé' : 'Terminer la séance';
    const nav = `<div class="nav"><button data-a="finir">${finir}</button>${dernier() ? '' : '<button data-a="aller" data-d="1">Exercice suivant</button>'}</div>`;
    const debut = { assistance: 'Commence avec beaucoup d’aide', lest: 'Commence sans poids ajouté' }[type(p)] || 'Commence léger';
    let dock;
    if (!mod) dock = dockLecture();
    else if (e.repos) dock = `<div class="repos"><div>${prochaine() < 0 ? 'Repos' : `Repos, puis série ${prochaine() + 1}`}<div class="temps" role="timer">${mmss(e.repos.reste)}</div></div><div><button class="pas" data-a="plus">+ 30 s</button><button class="pas" data-a="passer">Passer</button></div></div><div class="jauge"><i></i></div>${nav}`;
    else if (fini) dock = `<p>${complet ? 'Toutes tes séries sont faites' : 'Exercice terminé'}</p><button class="principal" data-a="suite">${complet ? finir : 'Exercice suivant'}</button>${complet ? '' : `<div class="nav"><button data-a="finir">${finir}</button></div>`}`;
    else dock = `<div class="titre"><span ${e.manque ? 'class="manque"' : ''}>${e.manque || `Série ${e.i + 1}, ${nom.toLowerCase()}`}</span><button data-a="cellule" data-i="${e.i}" data-c="${kg ? 'rep' : 'kg'}">${kg ? nomRep(p) : 'Charge'}</button></div>
      <div class="regle ${lg > 3.4 ? 'long' : ''} ${t ? '' : 'vide'}"><button class="pas" data-a="pas" data-d="-1" aria-label="${nom}, moins">${MOINS}</button><label><input id="champ" inputmode="${kg ? 'decimal' : 'numeric'}" value="${t}" placeholder="Écrire" enterkeyhint="${kg && S[e.i].rep === null ? 'next' : 'done'}" autocomplete="off" style="--l:${lg * .62}em" aria-label="${nom}, série ${e.i + 1}">${kg ? 'kg' : p.unite === 'secondes' ? 's' : 'rép.'}</label><button class="pas" data-a="pas" data-d="1" aria-label="${nom}, plus">${PLUS}</button></div>${nav}`;
    const images = q => VIGNETTES.includes(q.exercice_id);
    const tete = (q, k) => {
      const Z = series(s, q), n = Z.filter(z => z.ok).length, m = meilleure(q, Z), ouvert = k === e.x;
      const sous = ouvert || !n ? `${fois(q)}` : `${n} sur ${Z.length}, ${serie(q, m)}`;
      return `<h2><button class="tete" data-a="ouvrir" data-i="${k}" aria-expanded="${ouvert}">${images(q) ? `<img src="${image(q.exercice_id, 1)}" alt="">` : ''}<span><b>${esc(exercice(q).nom)}</b>${ouvert ? '' : `<small>${sous}</small>`}</span>${n === Z.length ? `<i class="fait" role="img" aria-label="Terminé">${COCHE}</i>` : ouvert ? '' : BAS}</button></h2>`;
    };
    const corps = `<div class="consigne"><span>${fois(p)}</span>${p.repos_s ? `<span>Repos ${duree(p.repos_s)}</span>` : ''}<button class="rir" data-a="feuille" data-f="rir">${effort(p)}</button></div>
      ${h || !enDirect() ? '' : `<p class="premiere">Première fois : ${debut.toLowerCase()}, puis augmente la difficulté à chaque série.</p>`}
      ${images(p) ? `<button class="vignettes" data-a="feuille" data-f="images" aria-label="Agrandir les images de départ et d’arrivée"><img src="${image(p.exercice_id, 1)}" alt=""><img src="${image(p.exercice_id, 2)}" alt=""></button>` : ''}
      ${avenir ? '' : `<table class="series"><thead><tr><th>Série</th><th>${h ? 'Dernière fois' : ''}</th><th>${type(p) === 'par_haltere' ? 'kg / halt.' : 'kg'}</th><th>${p.unite === 'secondes' ? 'Sec.' : 'Rép.'}</th><th>${mod ? 'Valider' : 'Faite'}</th></tr></thead><tbody>
      ${S.map((z, i) => `<tr class="${z.ok ? 'ok' : ''} ${R[i] ? 'rec' : ''} ${e.neuve === i ? 'neuf' : ''}"><td>${i + 1}${R[i] ? '<span class="record">Record</span>' : ''}</td><td>${h?.[i] ? `${fr(h[i].kg)} × ${h[i].rep}` : ''}</td>
        ${!mod ? `<td class="lu">${z.ok ? fr(z.kg) : '–'}</td><td class="lu">${z.ok ? z.rep : '–'}</td><td>${z.ok ? `<i class="fait" role="img" aria-label="Oui">${COCHE}</i>` : 'Non'}</td></tr>` : ['kg', 'rep'].map(c => `<td><button class="val ${z[c] === null ? 'vide' : ''} ${!e.repos && !fini && i === e.i && c === e.champ ? 'sel' : ''}" data-a="cellule" data-i="${i}" data-c="${c}" aria-label="Série ${i + 1}, ${c === 'kg' ? 'charge' : 'répétitions'} : ${z[c] === null ? 'à remplir' : fr(z[c])}. Modifier">${z[c] === null ? '–' : fr(z[c])}</button></td>`).join('') + `<td><button class="coche" data-a="cocher" data-i="${i}" aria-pressed="${z.ok}" aria-label="Valider la série ${i + 1}">${COCHE}</button></td></tr>`}`).join('')}</tbody></table>`}`;
    const reste = enDirect() || e.n === ouverte(), alerte = pleine || refuse || [...LOC.values()].some(x => x.refus);
    const M = manquantes(), arret = enDirect() && !faites && jours() >= 14 ? `Ta dernière séance date de ${Math.floor(jours() / 7)} semaines. Reprends plus léger aujourd’hui, puis remonte progressivement.` : '';
    const carte = M ? `<div class="avis"><p><b>Il te reste ${M.length > 1 ? 'les séances' : 'la séance'} ${M.map(s => s.lettre).join(' et ')} de la semaine ${e.n}.</b></p>${arret ? `<p>${arret}</p>` : ''}<button class="principal" data-a="rattraper">Rattraper la séance ${M[0].lettre}</button><button class="second" data-a="finSemaine">${e.n < semaines(bloc()).length ? `Passer à la semaine ${e.n + 1}` : 'Terminer le bloc'}</button></div>`
      : arret ? `<p class="avis">${arret}</p>` : e.corr && cor ? `<p class="avis ligne"><span>Correction en cours</span><button data-a="annuler">Annuler</button></p>` : '';
    return `<div class="ecran">${rangees()}${avisHtml()}${carte}${alerte ? envoiHtml() : ''}
      ${!faites && !M && enDirect() ? `<details ${e.echauf ? 'open' : ''}><summary>Échauffement ${BAS}</summary><p>5 minutes de cardio doux, puis 2 séries légères du premier exercice. Rien à noter.</p><p>Une douleur ? Arrête l’exercice et écris-moi sur WhatsApp.</p></details>` : ''}
      <h1 class="cache">Séance ${seance().lettre}, semaine ${e.n}</h1>${L.map((q, k) => `<section class="${k === e.x ? 'ouvert' : ''}">${tete(q, k)}${k === e.x ? corps : ''}</section>`).join('')}
      <div class="bas">${installer ? '<button class="lien" data-a="installer">Installer l’application</button>' : ''}${reste ? '<button class="lien" data-a="feuille" data-f="semaine">Terminer ma semaine</button>' : ''}${alerte ? '' : envoiHtml()}</div></div><div class="dock">${dock}</div>${onglets('seances')}`;
  },
  fin() {
    const s = etat(), L = liste(), tous = L.flatMap(p => series(s, p)), tot = tous.length, ok = tous.filter(z => z.ok).length, cor = correction();
    return `<div class="ecran"><div class="haut"><button data-a="retour">Revenir aux exercices</button></div><h1>Séance ${seance().lettre}, semaine ${e.n}</h1>
      <p class="doux" style="margin-top:6px">${ok === tot ? `${pl(ok, 'série')} sur ${tot}, tout est fait.` : `${pl(ok, 'série')} sur ${tot}. Les autres compteront comme non faites.`}</p>${avisHtml()}
      <ul class="lignes">${L.map(p => { const S = series(s, p), m = meilleure(p, S); return `<li class="rang"><span><b>${esc(exercice(p).nom)}</b><small>${pl(S.filter(z => z.ok).length, 'série')} sur ${S.length}</small></span><span>${m ? serie(p, m) : 'Non fait'}${records(s, p).includes(true) ? '<small class="record">Record</small>' : ''}</span></li>`; }).join('')}</ul>
      <label for="note">Une note pour ton coach ? <span class="doux">Facultatif</span></label><textarea id="note" maxlength="500" placeholder="Machine occupée, fatigue, question…">${esc(s.note)}</textarea>
      <p class="douleur">Une douleur ? Arrête l’exercice et écris-moi sur WhatsApp.</p>
      <div class="bas"><button class="principal" data-a="valider" ${ok ? '' : 'disabled'}>${cor ? 'Enregistrer la correction' : 'Valider la séance'}</button>${ok ? '' : '<p class="doux" style="margin-top:8px">Valide au moins une série pour terminer.</p>'}</div></div>`;
  },
  progres() {
    const L = suivis(), g = L.find(x => x.p.exercice_id === e.exo) || L.find(x => x.P.length > 1) || L[0];
    return `<div class="ecran"><h1 style="margin-top:14px">Ta progression</h1>${g ? `<label class="choix"><span>Exercice</span><select id="exo">${L.map(x => `<option value="${esc(x.p.exercice_id)}" ${x === g ? 'selected' : ''}>${esc(exercice(x.p).nom)}</option>`).join('')}</select>${BAS}</label>${courbe(g)}` : '<p class="avis">Tes charges apparaîtront ici après ta première séance validée.</p>'}</div>${onglets('progres')}`;
  },
  bilan() {
    const b = bloc(), W = semaines(b); let f = 0, t = 0;
    W.forEach(w => seances(b, w.numero).forEach(s => { t++; if (faite(w, s)) f++; }));
    const suivant = blocs().find(x => x.numero > b.numero), ids = new Set(W.map(w => w.id)), L = suivis(ids).slice(0, 4);
    return `<div class="ecran"><div class="haut"><button data-a="seances">Voir mes séances</button><span>Bloc ${b.numero}</span></div>${barres(b)}<h1 class="grand fete">Bloc terminé</h1><p style="font-size:20px;margin-top:10px">${f === t ? `Tu as fait tes ${t} séances.` : `Tu as fait ${pl(f, 'séance')} sur ${t}.`}</p>
      <ul class="lignes">${L.map(({ p, P }) => `<li class="rang"><span><b>${esc(exercice(p).nom)}</b><small>${ecart(p, P)}</small></span><span>${serie(p, P.at(-1).z)}</span></li>`).join('')}</ul>
      ${envoiHtml()}<div class="bas">${suivant ? `<button class="principal" data-a="blocSuivant">Ouvrir le bloc ${suivant.numero}</button>` : '<p>Ton prochain bloc apparaîtra ici dès que ton coach l’aura publié.</p>'}</div></div>${onglets('seances')}`;
  }
};

/** Meilleure série par semaine et par exercice, dans les séances validées. */
function suivis(ids) {
  const M = new Map();
  blocs().forEach(b => semaines(b).filter(w => !ids || ids.has(w.id)).forEach(w => D.seance.filter(s => s.bloc_id === b.id).sort(ordre).forEach(s => {
    const f = faiteEn(w, s); if (!f?.validee_le) return;
    prevus(s, w.numero).forEach(p => {
      const z = meilleure(p, series(f, p)); if (!z) return;
      const k = p.exercice_id + '|' + p.unite; if (!M.has(k)) M.set(k, { p, P: [] });
      const g = M.get(k), d = g.P.at(-1), rec = records(f, p).includes(true);
      if (d?.w === w) { d.z = mieux(p)(d.z, z); d.rec ||= rec; } else g.P.push({ w, b, z, rec });
    });
  })));
  return [...M.values()];
}
const signe = (n, unite) => `${n > 0 ? '+' : '−'} ${fr(Math.round(Math.abs(n) * 100) / 100)} ${unite}`;
function ecart(p, P) {
  if (P.length < 2) return 'Première fois';
  const a = P[0].z, z = P.at(-1).z, k = z.kg - a.kg, r = z.rep - a.rep;
  return k ? signe(k, type(p) === 'assistance' ? 'kg d’aide' : 'kg') : r ? signe(r, p.unite === 'secondes' ? 's' : 'rép.') : 'Stable';
}
/** Le résultat en une phrase, puis la courbe. Le détail reste replié. */
function courbe({ p, P }) {
  const parKg = P.some(q => q.z.kg !== P[0].z.kg), val = q => parKg ? q.z.kg : q.z.rep, s = p.unite === 'secondes', unite = parKg ? 'kg' : s ? 's' : 'rép.', aide = type(p) === 'assistance' && parKg;
  const a = P[0], z = P.at(-1), d = val(z) - val(a), n = fr(Math.round(Math.abs(d) * 100) / 100), plusieurs = a.b.id !== z.b.id;
  const depuis = `depuis la semaine ${a.w.numero}${plusieurs ? ` du bloc ${a.b.numero}` : ''}`;
  if (P.length < 2) return `<p class="grand">${serie(p, z.z)}</p><p class="phrase">Ta meilleure série, semaine ${z.w.numero}.</p><p class="avis">Ta courbe apparaîtra quand tu auras refait cet exercice une autre semaine.</p>`;
  const quoi = parKg ? `kg${aide ? ' d’aide' : ''}` : s ? 's' : 'rép.';
  const gagne = aide ? d < 0 : d > 0;
  const tete = d ? `<p class="grand ${gagne ? 'gain' : ''}">${d > 0 ? '+' : '−'} ${n} ${quoi}</p><p class="phrase">${depuis}${parKg ? '' : type(p) === 'lest' && !z.z.kg ? '' : ', à la même charge'}.</p>` : `<p class="grand">Stable</p><p class="phrase">${depuis}.</p>`;
  const toutes = blocs().flatMap(semaines), i0 = toutes.findIndex(w => w.id === a.w.id), rang = q => toutes.findIndex(w => w.id === q.w.id) - i0, N = rang(z) + 1;
  const W = 320, H = 190, ks = P.map(val), mn = Math.min(...ks), mx = Math.max(...ks), X = q => 30 + rang(q) * (W - 60) / (N - 1), Y = q => mx === mn ? 90 : 128 - (val(q) - mn) / (mx - mn) * 88;
  const bout = (q, voisin) => `<text class="fort" x="${X(q)}" y="${Y(q) + (val(q) < val(voisin) ? 26 : -14)}" text-anchor="middle">${fr(val(q))} ${unite}</text><text x="${X(q)}" y="182" text-anchor="middle">${plusieurs ? `Bloc ${q.b.numero}, s. ${q.w.numero}` : `Sem. ${q.w.numero}`}</text>`;
  return `${tete}<svg class="courbe" viewBox="0 0 ${W} ${H}" role="img" aria-label="${parKg ? nomCharge(p) : nomRep(p)} : de ${fr(val(a))} à ${fr(val(z))} ${unite}"><line x1="0" x2="${W}" y1="162" y2="162" stroke="var(--ligne)"/>
    <polyline points="${P.map(q => `${X(q)},${Y(q)}`).join(' ')}" fill="none" stroke="var(--em)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${P.map((q, i) => `<circle cx="${X(q)}" cy="${Y(q)}" r="${i === P.length - 1 ? 7 : 4}" fill="var(--em)" stroke="var(--bg)" stroke-width="2"/>`).join('')}${bout(a, P[1])}${bout(z, P.at(-2))}</svg>
    ${aide ? '<p class="avis">Ici, plus la courbe descend, plus tu progresses : la machine t’aide moins.</p>' : ''}
    <details class="semaine-detail" ${e.voir ? 'open' : ''}><summary>Voir chaque semaine ${BAS}</summary><ul class="lignes">${P.slice().reverse().map(q => `<li class="rang"><span>${plusieurs ? `Bloc ${q.b.numero}, semaine` : 'Semaine'} ${q.w.numero}</span><span>${serie(p, q.z)}${q.rec ? '<small class="record">Record</small>' : ''}</span></li>`).join('')}</ul></details>`;
}
const FEUILLES = {
  doute: () => { const p = prevu(), z = series(etat(), p)[e.doute]; return [`${douteux(p, z, series(etat(), p)) || 'Cette valeur'}, c’est bien ça ?`, z.kg ? 'Vérifie le chiffre avant de valider.' : 'Indique la charge affichée sur la machine ou sur les poids.', '<button class="principal" data-a="rectifier">Modifier</button><button class="second" data-a="confirmer">Oui, c’est ça</button>']; },
  images: () => { const x = prevu().exercice_id; return [esc(exercice(prevu()).nom), `<span class="agrandies"><img src="${image(x, 1)}" alt="">Départ<img src="${image(x, 2)}" alt="">Arrivée</span>`, '<button class="principal" data-a="fermer">Fermer</button>']; },
  rir: () => { const r = prevu().rir, s = prevu().unite === 'secondes'; return [s ? 'Jusqu’où tenir' : 'Répétitions en réserve (RIR)', s ? (r ? 'Arrête quand tu pourrais encore tenir quelques secondes avec une position propre.' : 'Tiens jusqu’à la dernière seconde avec une position propre.') : r ? `Arrête quand tu pourrais encore en faire ${r} propre${r > 1 ? 's' : ''}.` : 'Continue jusqu’à la dernière répétition propre.', '<button class="principal" data-a="fermer">J’ai compris</button>']; },
  semaine: () => { const N = semaines(bloc()).length; return ['Terminer ta semaine ?', `Il te reste : ${seances(bloc(), e.n).filter(s => !faite(sem(), s)).map(s => 'séance ' + s.lettre).join(', ')}. ${e.n < N ? `La semaine ${e.n + 1} s’ouvrira.` : 'Ton bloc sera terminé.'}`, '<button class="principal" data-a="finSemaine">Terminer ma semaine</button><button class="lien" data-a="fermer">Annuler</button>']; }
};

let pageAvant = '', etatDit = '';
const annonce = document.querySelector('#annonce');
/** Dit aux lecteurs d'écran ce qui vient de changer. La zone reste en place : elle est lue une seule fois. */
function dire() {
  const etat = app.querySelector('.etat')?.textContent || '', m = [e.dit, e.avis, e.manque, etat !== etatDit && etat].filter(Boolean).join(' ');
  etatDit = etat; e.dit = '';
  if (m) annonce.textContent = m === annonce.textContent ? m + '\u00a0' : m;
}
function rendre() {
  if (!CODE || !D || !blocs().length) { app.innerHTML = PAGES.attente(); dire(); return; }
  cadrer();
  const f = document.activeElement, d = app.contains(f) && f.dataset.a ? f.dataset : null;
  const garde = d ? Object.entries(d).map(([k, v]) => `[data-${k}="${v}"]`).join('') : null;
  const page = [e.page, e.seance, e.n, e.exo].join(), meme = page === pageAvant, y = app.querySelector('.ecran')?.scrollTop || 0; pageAvant = page;
  const fe = e.feuille && FEUILLES[e.feuille]();
  app.innerHTML = PAGES[e.page]() + (fe ? `<div class="voile"><div class="feuille" role="dialog" aria-modal="true" aria-label="${fe[0]}"><h2 class="exo">${fe[0]}</h2><p>${fe[1]}</p>${fe[2]}</div></div>` : '');
  e.neuve = null; // l'animation ne se joue qu'une fois
  if (meme) app.querySelector('.ecran').scrollTop = y;
  if (fe) { [...app.children].forEach(c => { if (!c.classList.contains('voile')) c.inert = true; }); app.querySelector('.feuille button').focus({ preventScroll: true }); }
  else if (e.rendreA) { app.querySelector(e.rendreA)?.focus({ preventScroll: true }); e.rendreA = null; }
  else if (garde) app.querySelector(garde)?.focus({ preventScroll: true });
  if (e.ecrire) { e.ecrire = false; app.querySelector('#champ')?.focus(); } // deuxième appui sur la même case : le clavier s'ouvre
  if (e.montrer) { e.montrer = false; app.querySelector(`tbody tr:nth-child(${e.i + 1})`)?.scrollIntoView({ block: 'nearest' }); }
  if (e.page === 'seance' && e.vuX !== e.x && (meme || e.x)) { // l'exercice qu'on vient d'ouvrir doit être visible en entier
    const o = app.querySelector('section.ouvert'), c = app.querySelector('.ecran'), a = o.getBoundingClientRect(), b = c.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) c.scrollTop += Math.min(a.bottom - b.bottom + 12, a.top - b.top - 4);
  }
  e.vuX = e.page === 'seance' ? e.x : null;
  app.querySelectorAll('.puce[aria-current]').forEach(b => { const l = b.parentNode, d = b.offsetLeft + b.offsetWidth - l.offsetLeft - l.clientWidth; if (d > 0) l.scrollLeft = d; });
  dire(); jauge(); memoriser(); reculer(); eveil();
}
/** Nouvelles venues de la base : ne jamais remplacer un champ pendant qu'on écrit dedans. */
function actualiser() { if (!document.activeElement?.matches?.('input,textarea,select')) rendre(); }
function jauge() { const j = app.querySelector('.jauge i'); if (j && e.repos) j.style.transform = `scaleX(${Math.min(1, e.repos.reste / e.repos.total)})`; }

// Android peut fermer l'application pendant une séance : on retient où en est le client
function memoriser() { ecrire(MOI + 'ici', ['seance', 'fin'].includes(e.page) && enDirect() ? { le: Date.now(), page: e.page, bloc: e.bloc, n: e.n, seance: e.seance, x: e.x, repos: e.repos } : null); }
function reprendre() {
  const i = lire(MOI + 'ici');
  if (!D || !i || Date.now() - i.le > 3 * 3600000 || !ligne('bloc', i.bloc) || !semaine(ligne('bloc', i.bloc), i.n)) return;
  Object.assign(e, { page: i.page, bloc: i.bloc, n: i.n, seance: i.seance, x: i.x });
  if (!seance() || !enDirect() || !liste()[i.x]) return Object.assign(e, { page: 'seance', seance: null, x: 0 });
  ouvrirSeance(sem(), seance());
  if (i.page === 'seance') { placer(); if (i.repos && i.repos.fin > Date.now()) e.repos = i.repos; }
}
// Le bouton retour du téléphone revient à l'écran précédent au lieu de fermer l'application
let recul = false;
const auFond = () => !e.feuille && ['seance', 'bilan'].includes(e.page);
function reculer() { if (!auFond() && !recul) { recul = true; history.pushState('v2', ''); } }
addEventListener('popstate', () => {
  recul = false; if (auFond()) return;
  if (e.feuille) agir.fermer(); else if (e.page === 'fin') agir.retour(); else e.page = 'seance';
  rendre();
});
// Écran allumé pendant le repos
let veille = null, demande = false;
async function eveil() {
  if (e.repos && !veille && !demande && document.visibilityState === 'visible') { demande = true; try { veille = await navigator.wakeLock?.request('screen') || null; veille?.addEventListener('release', () => veille = null); } catch {} demande = false; }
  if (!e.repos && veille) veille.release();
}

/* ---------- Gestes ---------- */
function placer() { const n = prochaine(); e.i = n < 0 ? 0 : n; e.champ = 'kg'; e.corrige = false; e.manque = ''; }
function ouvrirExo(x) { e.page = 'seance'; e.x = x; e.repos = null; placer(); }
function changer(v) {
  const s = etat(), S = series(s, prevu()), c = e.champ;
  v = c === 'kg' ? Math.min(1000, Math.max(0, Math.round(v * 100) / 100)) : Math.min(999, Math.max(1, Math.round(v)));
  S[e.i][c] = v; S[e.i].touche = true; e.manque = '';
  S.forEach((y, i) => { if (i > e.i && !y.ok && (c === 'kg' || y.rep === null)) { y[c] = v; y.touche = true; } }); // les séries suivantes reprennent la valeur
  modifier(s);
}
const agir = {
  seances: () => { if (e.page === 'seance') maintenant(); else e.page = 'seance'; }, maintenant,
  semaine: d => { if (+d.n !== e.n) choisir(+d.n, +d.n === ouverte() ? null : e.seance); }, seance: d => { if (d.s !== e.seance) choisir(e.n, d.s); },
  corriger: () => { e.corr = true; e.brouillon = correction() ? structuredClone(etat()) : null; preparer(); if (correction()) { e.x = 0; placer(); } },
  annuler: () => { abandonner(); e.avis ||= 'Correction annulée.'; e.x = 0; placer(); },
  rattraper: () => { const s = manquantes()?.[0]; ecrire(MOI + 'rattrape', sem().id + lundi(Date.now())); choisir(e.n, s?.id); },
  coller: () => { const m = app.querySelector('#collage').value.match(/[0-9a-f]{64}/); if (!m) { e.manque = 'Ce lien est incomplet. Copie-le en entier depuis le message de ton coach.'; return; } ecrire('code', m[0]); location.reload(); },
  confirmer: () => { const p = prevu(), z = series(etat(), p)[e.doute]; e.sur = [p.id, z.kg, z.rep].join(); e.feuille = null; agir.cocher({ i: e.doute }); },
  rectifier: () => { const z = series(etat(), prevu())[e.doute]; e.feuille = null; e.i = e.doute; e.champ = z.rep > 30 && z.kg ? 'rep' : 'kg'; e.corrige = e.ecrire = true; },
  bilan: () => { abandonner(); e.page = 'bilan'; }, blocSuivant: () => { e.bloc = blocs().find(x => x.numero > bloc().numero).id; choisir(enCours(bloc())?.numero || 1); },
  charger: () => { refuse = ''; horsLigne = false; vuLe = 0; synchroniser(); },
  installer: async () => { const i = installer; installer = null; await i.prompt(); },
  progres: () => { abandonner(); e.page = 'progres'; e.voir = false; e.repos = null; },
  aller: d => { const x = e.x + +d.d; if (x >= liste().length) { e.page = 'fin'; e.repos = null; } else ouvrirExo(x); },
  ouvrir: d => { if (+d.i !== e.x) ouvrirExo(+d.i); }, finir: () => agir.aller({ d: liste().length }),
  suite: () => { const reste = liste().map((p, k) => series(etat(), p).some(z => !z.ok) ? k : -1).filter(k => k >= 0), k = reste.find(k => k > e.x) ?? reste[0]; k === undefined ? agir.finir() : ouvrirExo(k); },
  retour: () => ouvrirExo(Math.min(e.x, liste().length - 1)),
  valider: () => {
    const s = etat(), cor = correction(), n = e.n, l = seance().lettre, avant = finie(sem());
    if (!cochees(s)) return;
    if (s === e.brouillon) { e.brouillon = null; delete s.change; } // la correction devient la séance
    if (!cor) dater(s);
    modifier(s); marquerFinie(sem()); planifier(100); e.page = 'seance'; e.corr = false; e.x = 0; placer();
    e.avis = cor ? `Séance ${l} corrigée.` : `Séance ${l} validée.`;
    if (avant || !finie(sem())) return;
    if (enCours(bloc())) e.avis += ` Semaine ${n} finie, la semaine ${n + 1} est ouverte.`; else e.page = 'bilan';
  },
  finSemaine: () => {
    const n = e.n;
    seances(bloc(), n).forEach(q => { const s = faiteEn(sem(), q); if (s && !s.validee_le && cochees(s)) { dater(s); modifier(s); } }); // une séance entamée compte
    FINS[sem().id] = { le: suivantDe([...LOC.values()].map(s => s.modifie_le || '').sort().at(-1)), envoyee: false }; ecrire(MOI + 'fins', FINS);
    e.feuille = null; planifier(100);
    if (enCours(bloc())) { choisir(n + 1); e.avis = `Semaine ${n} finie. La semaine ${n + 1} est ouverte.`; } else e.page = 'bilan';
  },
  feuille: d => { e.feuille = d.f; }, fermer: () => { e.rendreA = `[data-f="${e.feuille}"]`; e.feuille = null; },
  pas: d => { const v = series(etat(), prevu())[e.i][e.champ], kg = e.champ === 'kg', pas = kg ? pasKg(prevu()) : prevu().unite === 'secondes' ? 5 : 1; changer(v === null ? (kg ? pas : prevu().rep_min) : v + +d.d * pas); },
  cellule: d => { e.ecrire = !e.repos && e.i === +d.i && e.champ === d.c && !!app.querySelector('#champ'); e.repos = null; e.i = +d.i; e.champ = d.c; e.corrige = true; e.manque = ''; },
  cocher: d => {
    const i = +d.i, s = etat(), S = series(s, prevu()), z = S[i], k = cle(prevu(), i);
    if (z.ok) { s.retirees = [...new Set([...(s.retirees || []), k])]; z.ok = false; z.touche = true; e.repos = null; modifier(s); return placer(); }
    if (z.kg === null || z.rep === null) { e.repos = null; e.i = i; e.champ = z.kg === null ? 'kg' : 'rep'; e.corrige = true; e.manque = z.kg === null ? `Indique la charge de la série ${i + 1}.` : `Indique tes ${nomRep(prevu()).toLowerCase()}, série ${i + 1}.`; return; }
    if (e.sur !== [prevu().id, z.kg, z.rep].join() && douteux(prevu(), z, S)) { e.repos = null; e.doute = i; e.feuille = 'doute'; return; }
    s.retirees = (s.retirees || []).filter(x => x !== k);
    z.ok = true; z.touche = true; z.le = correction() ? z.le || s.validee_le : new Date().toISOString(); /* corriger ne change pas la date */ e.echauf = false; modifier(s); placer(); e.montrer = true; e.neuve = i;
    const r = prevu().repos_s; e.dit = `Série ${i + 1} validée.${records(s, prevu())[i] ? ' Record.' : ''}${enDirect() && r ? ` Repos ${duree(r)}.` : ''}`;
    if (enDirect() && r) e.repos = { fin: Date.now() + r * 1000, total: r, reste: r };
  },
  plus: () => { e.repos.fin += 30000; e.repos.total += 30; e.repos.reste += 30; }, passer: () => e.repos = null
};
function tic() {
  if (!e.repos) return;
  e.repos.reste = Math.max(0, Math.ceil((e.repos.fin - Date.now()) / 1000));
  if (!e.repos.reste) { e.repos = null; e.dit = 'Repos terminé.'; navigator.vibrate?.([300, 150, 300]); return rendre(); }
  const t = app.querySelector('.temps'); if (t) t.textContent = mmss(e.repos.reste); jauge();
}
app.addEventListener('click', ev => { if (ev.target.classList.contains('voile')) { agir.fermer(); return rendre(); } const b = ev.target.closest('[data-a]'); if (b) { e.avis = ''; agir[b.dataset.a](b.dataset); rendre(); } });
app.addEventListener('toggle', ev => { if (ev.target.matches('.semaine-detail')) e.voir = ev.target.open; else if (ev.target.matches('details')) e.echauf = ev.target.open; }, true);
app.addEventListener('focusin', ev => { if (ev.target.id === 'champ') ev.target.select(); });
app.addEventListener('input', ev => {
  if (ev.target.id === 'champ') { const l = longueur(ev.target.value); ev.target.style.setProperty('--l', l * .62 + 'em'); ev.target.closest('.regle').classList.toggle('long', l > 3.4); }
  if (ev.target.id === 'note') { const s = etat(); s.note = ev.target.value; s.noteTouchee = true; modifier(s); } });
app.addEventListener('change', ev => {
  if (ev.target.id === 'exo') { e.exo = ev.target.value; e.voir = false; rendre(); app.querySelector('#exo').focus(); return; }
  if (ev.target.id !== 'champ') return;
  const t = ev.target.value.trim().replace(',', '.'), v = Number(t); if (t && Number.isFinite(v) && v >= 0 && v <= 1000 && (e.champ === 'kg' || v >= 1)) changer(v); else if (t) e.manque = e.champ === 'kg' ? 'Écris un nombre, par exemple 62,5.' : 'Écris un nombre entier, par exemple 10.';
  setTimeout(() => { if (e.page === 'seance') actualiser(); }, 150); // différé : ne pas remplacer le bouton sous le doigt
});
app.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.id === 'champ') {
    ev.target.blur(); const z = series(etat(), prevu())[e.i];
    if (e.champ === 'kg' && !e.manque && z.kg !== null && z.rep === null) { e.champ = 'rep'; e.corrige = e.ecrire = true; rendre(); } // charge écrite : place aux répétitions
  } if (ev.key === 'Escape' && e.feuille) { agir.fermer(); rendre(); } });

/* ---------- Démarrage ---------- */
let installer = null;
addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installer = ev; actualiser(); });
addEventListener('online', synchroniser);
addEventListener('hashchange', () => location.reload()); // un nouveau lien ouvert dans la même page
addEventListener('storage', ev => { if (ev.key?.startsWith(PRE + MOI) && !ev.key.endsWith(':ici')) { charger(); actualiser(); } }); // application ouverte deux fois
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tic(); eveil(); if (!e.corr) { validerOubliees(); actualiser(); } synchroniser(); } else if (enAttente()) synchroniser(); });
if (CODE) navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(() => {});
charger();
LOC.forEach(s => delete s.refus); Object.values(FINS).forEach(f => delete f.refus); // chaque ouverture redonne sa chance à ce qui avait été refusé
reprendre(); validerOubliees(); setInterval(tic, 250); rendre(); synchroniser();
