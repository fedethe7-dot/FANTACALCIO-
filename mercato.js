'use strict';
/* Mercato: svincolati, crediti, proposte di acquisto e PDF (rosa e piano acquisti). */

const SQUADRE = { ata: 'atalanta', bol: 'bologna', cag: 'cagliari', com: 'como', fio: 'fiorentina', fro: 'frosinone', gen: 'genoa', int: 'inter', juv: 'juventus', laz: 'lazio', lec: 'lecce', mil: 'milan', mon: 'monza', nap: 'napoli', par: 'parma', rom: 'roma', sas: 'sassuolo', tor: 'torino', udi: 'udinese', ven: 'venezia' };
const sigla = s => norm(s).slice(0, 3);

/* Lista svincolati: righe "Nome - Ven (Dd;E)", anche con il numero di riga davanti */
function leggiLista(testo) {
  const out = [], visti = new Set();
  String(testo).split(/\r?\n/).forEach(r => {
    const m = r.match(/^\s*(?:\d+[\t.)]?\s+)?(.+?)\s+-\s+([A-Za-z]{3})\s*\(([^)]+)\)\s*$/);
    if (!m || !SQUADRE[m[2].toLowerCase()]) return;
    const x = { n: m[1].replace(/\s+/g, ' ').trim(), s: m[2].toLowerCase(), r: m[3].toUpperCase().split(/[;,/\s]+/).filter(Boolean).join(',') };
    const k = norm(x.n) + x.s;
    if (!visti.has(k)) { visti.add(k); out.push(x); }
  });
  return out;
}
const listaInTesto = l => l.map(x => `${x.n}|${x.s}|${x.r}`).join('\n');
const testoInLista = t => String(t || '').split('\n').filter(Boolean).map(r => { const [n, s, rr] = r.split('|'); return { n, s, r: rr }; });
const ruoliL = r => String(r || '').split(',');

/* Gruppo di ruolo di un giocatore (uno solo, per non proporre due volte lo stesso taglio) */
const GRUPPI = [['P', 'Portiere'], ['PC', 'Punta'], ['DC', 'Difensore centrale'], ['E', 'Esterno'], ['TZ', 'Terzino'], ['MC', 'Centrocampista'], ['WT', 'Ala / trequartista'], ['A', 'Attaccante di raccordo']];
function gruppo(ruoli) {
  const h = (...x) => x.some(k => ruoli.includes(k));
  return h('P') ? 'P' : h('PC') ? 'PC' : h('DC') ? 'DC' : h('E') ? 'E' : h('DD', 'DS') ? 'TZ' : h('M', 'C') ? 'MC' : h('W', 'T') ? 'WT' : h('A') ? 'A' : '';
}

/* Indice dei voti di tutti i giocatori (arriva dallo script aggiornato) */
function indiceTutti() {
  const T = S?.tutti; if (!T) return null;
  const nomi = {}, cod = {};
  Object.entries(T.giocatori || {}).forEach(([c, g]) => { cod[c] = g; (nomi[norm(g[0])] ||= []).push(g); });
  return { nomi, cod, giornate: T.giornate || [] };
}
function cercaStat(I, nome, squadra, codice) {
  if (codice && I.cod[codice]) return I.cod[codice];
  const sq = sigla(SQUADRE[squadra] || squadra);
  let c = I.nomi[norm(nome)] || [];
  if (c.length > 1) c = c.filter(g => sigla(g[1]) === sq);
  return c.length === 1 ? c[0] : null;
}
/* g = [nome, squadra, presenze, sommaVoti, Gf, Gs, Rp, Rs, Rf, Au, Amm, Esp, Ass, ultime]
   rendimento = fantamedia sopra il 5 × quanto spesso gioca (così conta anche la continuità) */
function misura(g, rep, I) {
  const vuoto = { pres: 0, fm: null, val: 0, recenti: 0, gol: 0, ass: 0 };
  if (!g) return vuoto;
  const [, , pres, voti, Gf, Gs, Rp, Rs, Rf, Au, Amm, Esp, Ass, ultime] = g;
  if (!pres) return vuoto;
  const b = Object.assign(bonus(), { imbattuto: 0 });
  const fm = fv({ Voto: voti, Gf, Gs, Rp, Rs, Rf, Au, Amm, Esp, Ass }, b, rep) / pres;
  const ultime3 = I.giornate.slice(-3);
  const recenti = (ultime || []).filter(x => ultime3.includes(x)).length;
  let val = Math.max(0, fm - 5) * Math.min(1, pres / Math.max(1, I.giornate.length));
  if (!recenti) val *= 0.6;
  return { pres, fm, val, recenti, gol: Gf + Rf, ass: Ass };
}
const REP_GR = { P: 'P', PC: 'A', A: 'A', DC: 'D', TZ: 'D', E: 'D', MC: 'C', WT: 'C' };

/* Proposte: per ogni ruolo il mio più debole e i tre svincolati migliori (piano A, B, C) */
function proposte() {
  const I = indiceTutti(); if (!I) return null;
  const d = D(); const cfg = S.config || {};
  const liberi = testoInLista(cfg.svincolati);
  const scartati = new Set(String(cfg.scartati || '').split('\n').filter(Boolean));
  const mieiNomi = new Set(d.rosa.map(p => norm(p.Nome)));
  const miei = d.rosa.map(p => {
    const gr = gruppo(ruoliDi(p)), m = misura(cercaStat(I, p.Nome, p.Squadra, p.Cod), REP_GR[gr] || 'C', I);
    if (d.st[p.Id]?.stato.m === 'inf') m.val = 0;
    return { p, gr, ...m };
  });
  const out = [];
  GRUPPI.forEach(([gr, nome]) => {
    let mio = miei.filter(x => x.gr === gr);
    // il secondo portiere della stessa squadra di un mio titolare resta: è la copertura
    if (gr === 'P') mio = mio.filter(x => !mio.some(y => y !== x && y.p.Squadra === x.p.Squadra && y.val > x.val));
    if (!mio.length) return;
    const debole = mio.slice().sort((a, b) => a.val - b.val || a.pres - b.pres)[0];
    const alt = liberi.filter(x => gruppo(ruoliL(x.r)) === gr && !mieiNomi.has(norm(x.n)) && !scartati.has(x.n))
      .map(x => ({ ...x, ...misura(cercaStat(I, x.n, x.s), REP_GR[gr], I) }))
      .filter(x => x.recenti && x.val > debole.val + 0.15)
      .sort((a, b) => b.val - a.val).slice(0, 3);
    if (alt.length) out.push({ gr, nome, debole, alt, guadagno: alt[0].val - debole.val });
  });
  out.sort((a, b) => b.guadagno - a.guadagno);
  // tetto di spesa: i crediti divisi fra le 4 mosse che migliorano di più
  const crediti = Number(cfg.crediti) || 0;
  const tot = sum(out.slice(0, 4).map(x => x.guadagno));
  out.forEach((x, i) => { x.quota = i < 4 ? x.guadagno / tot : 0; x.tetto = i < 4 && crediti ? Math.max(1, Math.floor(crediti * x.quota)) : null; });
  return out;
}
const tettoTxt = x => x.tetto != null ? `${x.tetto} cr` : x.quota ? `${Math.round(x.quota * 100)}%` : '–';

function vMercato() {
  const cfg = S.config || {}; const n = testoInLista(cfg.svincolati).length;
  const pr = proposte();
  const gio = S.tutti?.giornate || [];
  const caricate = D().gA;
  const mancanti = caricate.filter(g => !gio.includes(g));
  let corpo;
  if (!pr) corpo = '<div class="card">Per le proposte serve lo <b>script aggiornato</b> sul foglio (nuova versione del deployment).</div>';
  else if (!n) corpo = '<div class="card">Incolla qui sopra la lista degli svincolati.</div>';
  else if (!gio.length) corpo = '<div class="card">Ricarica i file dei voti (Altro → Carica voti): da ora salvo quelli di tutti i giocatori.</div>';
  else corpo = (mancanti.length ? `<div class="card small">Mancano i voti di tutti per le giornate ${mancanti.join(', ')}: ricarica quei file per confronti più precisi.</div>` : '')
    + (pr.length ? pr.map((x, i) => `<div class="card"><div class="card-head"><h3>${i + 1}. ${x.nome}</h3><span class="chip">tetto ${tettoTxt(x)}</span></div>
      <div class="small" style="color:var(--loss)">Togli: <b>${esc(x.debole.p.Nome)}</b> · ${fmt(x.debole.fm)} · ${x.debole.pres} pres.</div>
      <div class="list">${x.alt.map((a, j) => `<div class="li"><div class="grow"><div class="name">${'ABC'[j]}. ${esc(a.n)}</div><div class="sub">${esc(a.s.toUpperCase())} · ${esc(a.r.replace(/,/g, '/'))} · ${a.pres} pres. · ${a.gol} gol · ${a.ass} assist</div></div>
        <div class="right"><div class="big">${fmt(a.fm)}</div></div><button class="btn" data-scarta="${esc(a.n)}" aria-label="Scarta ${esc(a.n)}">×</button></div>`).join('')}</div></div>`).join('')
      : '<div class="card">Nessuno svincolato migliore dei tuoi, per ora.</div>');
  return `<div class="head"><div><div class="eyebrow">${n} svincolati · voti di ${gio.length} giornate</div><h1>Mercato</h1></div></div>
  <div class="grid">
    <div class="card">
      <div class="field"><label for="mCr">Crediti che hai da spendere</label><input class="input" id="mCr" type="number" min="0" inputmode="numeric" value="${esc(cfg.crediti ?? '')}"></div>
      <div class="field"><label for="mLi">Nuova lista svincolati (sostituisce la vecchia)</label><textarea class="input" id="mLi" rows="4" placeholder="Varela G. - Mon (Pc)"></textarea></div>
      <button class="btn primary block" id="mSalva">Salva</button>
      ${cfg.scartati ? '<button class="btn block" id="mRipr" style="margin-top:8px">Ripristina i nomi scartati</button>' : ''}
    </div>
    <div class="card"><div class="row"><button class="btn block" id="pdfRosa">PDF rosa</button><button class="btn block" id="pdfPiano" ${pr?.length ? '' : 'disabled'}>PDF acquisti</button></div></div>
    ${corpo}
    <div class="small muted">La "×" scarta un nome (infortunato, già preso…). L'app non conosce le notizie dell'ultima ora: controllale prima di comprare.</div>
  </div>`;
}
function bindMercato(root) {
  const salva = root.querySelector('#mSalva'); if (!salva) return;
  salva.onclick = () => {
    const testo = root.querySelector('#mLi').value;
    const cr = root.querySelector('#mCr').value;
    const obj = { crediti: cr === '' ? '' : Number(cr) };
    if (testo.trim()) {
      const l = leggiLista(testo);
      if (!l.length) { toast('Non riconosco nessun giocatore nella lista'); return; }
      obj.svincolati = listaInTesto(l); obj.scartati = '';
      if (obj.svincolati.length > 45000) { toast('Lista troppo lunga per il foglio'); return; }
    }
    write('saveConfig', obj, obj.svincolati ? `Lista salvata: ${obj.svincolati.split('\n').length} svincolati` : 'Crediti salvati');
  };
  root.querySelectorAll('[data-scarta]').forEach(b => b.onclick = () => write('saveConfig', { scartati: [S.config?.scartati, b.dataset.scarta].filter(Boolean).join('\n') }, 'Scartato ' + b.dataset.scarta));
  const r = root.querySelector('#mRipr'); if (r) r.onclick = () => write('saveConfig', { scartati: '' }, 'Nomi ripristinati');
  root.querySelector('#pdfRosa').onclick = pdfRosa;
  root.querySelector('#pdfPiano').onclick = pdfPiano;
}

/* ───────── PDF (solo testo, senza librerie) ───────── */
function creaPDF(righe) { // righe: [testo, 't' titolo | 'h' sezione | ''] 
  const pulisci = s => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7e\xa0-\xff]/g, c => c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?');
  const pagine = [[]]; let y = 800;
  righe.forEach(([testo, tipo]) => {
    const size = tipo === 't' ? 18 : tipo === 'h' ? 13 : 11;
    const max = Math.floor(515 / (size * 0.52));
    const parti = []; let riga = '';
    pulisci(testo).split(' ').forEach(w => { if (riga && (riga + ' ' + w).length > max) { parti.push(riga); riga = '   ' + w; } else riga += (riga ? ' ' : '') + w; });
    parti.push(riga);
    if (tipo === 'h') y -= 8;
    parti.forEach(p => {
      if (y < 45) { pagine.push([]); y = 800; }
      pagine[pagine.length - 1].push(`BT /F${tipo ? 2 : 1} ${size} Tf 40 ${y} Td (${p.replace(/[\\()]/g, '\\$&')}) Tj ET`);
      y -= size + 5;
    });
  });
  const obj = ['<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  pagine.forEach(p => {
    const c = p.join('\n'); const n = obj.length + 1;
    kids.push(`${n} 0 R`);
    obj.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${n + 1} 0 R >>`);
    obj.push(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  });
  obj[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n'; const off = [];
  obj.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n` + off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
    + `trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Uint8Array.from(out, c => c.charCodeAt(0));
}
function scarica(nome, bytes) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  toast('PDF scaricato');
}
const oggi = () => new Date().toISOString().slice(0, 10);

function pdfRosa() {
  const d = D(); const salvata = S.config?.formazione;
  const F = salvata?.modulo && (salvata.slot || []).filter(id => d.byId[id] && attivo(d.byId[id])).length === 11
    ? salvata : Object.keys(MODULI).map(m => ({ modulo: m, ...bestXI(m) })).sort((a, b) => a.buchi - b.buchi || b.tot - a.tot)[0];
  const riga = p => { const s = d.st[p.Id]; return `${p.Nome} (${ruoliDi(p).map(r => RUOLI[r]?.l || r).join('/')}, ${p.Squadra || '-'}) - ${s.pres} pres., fantamedia ${fmt(s.fm)}, ${s.gol} gol, ${s.ass} assist${s.stato.m ? ' - ' + s.stato.testo : ''}`; };
  const slots = slotsDi(F.modulo);
  const righe = [[`${S.config?.squadra || 'La mia rosa'} - rosa`, 't'], [`${S.config?.lega || 'Fantacalcio Mantra'}. Dati al ${new Date().toLocaleDateString('it-IT')}. Crediti da spendere: ${S.config?.crediti || S.config?.crediti === 0 ? S.config.crediti || 0 : 'non indicati'}.`, ''], [`Titolari (${F.modulo})`, 'h']];
  F.slot.forEach((id, i) => righe.push([`${slotLabel(slots[i])}: ${d.byId[id] ? riga(d.byId[id]) : '-'}`, '']));
  righe.push(['Riserve', 'h']);
  d.rosa.filter(p => !F.slot.includes(p.Id)).sort((a, b) => ORDINE_RUOLI.indexOf(ruoliDi(a)[0]) - ORDINE_RUOLI.indexOf(ruoliDi(b)[0])).forEach(p => righe.push([riga(p), '']));
  scarica(`Rosa-${oggi()}.pdf`, creaPDF(righe));
}
function pdfPiano() {
  const pr = proposte(); if (!pr?.length) return;
  const righe = [['Piano acquisti', 't'], [`${new Date().toLocaleDateString('it-IT')} - crediti: ${S.config?.crediti || 'non indicati'}`, '']];
  pr.forEach((x, i) => {
    righe.push([`${i + 1}. ${x.nome} - tetto ${tettoTxt(x)}`, 'h'], [`Togli: ${x.debole.p.Nome} (fantamedia ${fmt(x.debole.fm)}, ${x.debole.pres} pres.)`, '']);
    x.alt.forEach((a, j) => righe.push([`Piano ${'ABC'[j]}: ${a.n} (${a.s.toUpperCase()}) - fantamedia ${fmt(a.fm)}, ${a.pres} pres., ${a.gol} gol`, '']));
  });
  righe.push(['Contromosse', 'h'], ['- Non superare il tetto: se il piano A costa troppo, passa al B.', ''], ['- Se si offre a buste, evita le cifre tonde.', ''],
    ['- Se si chiama a voce, chiama prima nomi forti che non ti servono.', ''], ['- Non svincolare nessuno finché non hai il sostituto, se il regolamento lo permette.', ''], ['- Prima di comprare controlla infortuni e probabili formazioni.', '']);
  scarica(`Piano-acquisti-${oggi()}.pdf`, creaPDF(righe));
}
