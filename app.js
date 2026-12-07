// Steindepot – eigene App
// Aufbau: Helfer → Bewertung → Speicher → Katalog → Ansichten → Set-Dialog → Scanner → Daten → Start
"use strict";

// ================================================================ Helfer
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eurFmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const eur0Fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur = (v) => (v == null || !isFinite(v) ? "–" : eurFmt.format(v));
const eurSigned = (v) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + eurFmt.format(Math.abs(v)));
const pct = (v) => (v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1).replace(".", ",") + " %");
const fmtDate = (iso) => { if (!iso) return "–"; const [y, m, d] = iso.split("-"); return `${d}.${m}.${y}`; };
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const median = (arr) => { const a = [...arr].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
function parseNum(v) {
  let s = String(v ?? "").trim().replace(/[€\s]/g, "");
  if (!s) return NaN;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}
function vsRrp(price, rrp) {
  if (price == null || !rrp) return "";
  const d = (price / rrp - 1) * 100;
  return Math.abs(d) < 0.5 ? "zur UVP" : `${Math.abs(d).toFixed(0)} % ${d < 0 ? "unter" : "über"} UVP`;
}
let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2600); }
const trendClass = (v) => (v == null ? "none" : v >= 0 ? "up" : "down");

// ================================================================ Bewertung
// Marktwert = gewichteter Median aller Preise (inkl. Versand) der letzten 30 Tage.
// Gewicht = Preisart (Verkauft 1,0 · Shop 0,8 · Marktplatz 0,6) × Aktualität (Halbwertszeit 14 Tage).
// Ausreißer unter 50 % oder über 200 % des einfachen Medians fallen heraus.
const SOURCES = ["Idealo", "Amazon", "eBay", "eBay (verkauft)", "BrickLink", "BrickLink (verkauft)", "LEGO.com", "ProShop", "Galaxus", "Smyths Toys", "Kleinanzeigen", "Sonstige"];
const KIND_W = { sold: 1, shop: 0.8, market: 0.6 };
const KIND_LABEL = { sold: "Verkauft", shop: "Shop", market: "Marktplatz" };
const SOLD = new Set(["eBay (verkauft)", "BrickLink (verkauft)"]);
const MARKET = new Set(["eBay", "BrickLink", "Kleinanzeigen"]);
const WINDOW_DAYS = 30, HALF_LIFE_DAYS = 14;
const offerKind = (o) => (o.kind && KIND_W[o.kind] ? o.kind : SOLD.has(o.source) ? "sold" : MARKET.has(o.source) ? "market" : "shop");

function wMedian(items) {
  const a = [...items].sort((x, y) => x.v - y.v);
  const half = a.reduce((s, i) => s + i.w, 0) / 2;
  let acc = 0;
  for (let i = 0; i < a.length; i++) {
    acc += a[i].w;
    if (Math.abs(acc - half) < 1e-9 && i + 1 < a.length) return (a[i].v + a[i + 1].v) / 2;
    if (acc > half) return a[i].v;
  }
  return a[a.length - 1].v;
}
function valueAt(offers, day) {
  const end = new Date(day + "T00:00:00").getTime(), start = end - (WINDOW_DAYS - 1) * 864e5;
  const items = [];
  for (const o of offers) {
    const t = new Date(o.date + "T00:00:00").getTime();
    if (t < start || t > end) continue;
    const kind = offerKind(o);
    items.push({ v: o.price + (o.shipping || 0), kind, w: KIND_W[kind] * Math.pow(0.5, (end - t) / 864e5 / HALF_LIFE_DAYS) });
  }
  if (!items.length) return null;
  const m = median(items.map((i) => i.v)), lo = m * 0.5, hi = m * 2;
  const kept = items.filter((i) => i.v >= lo && i.v <= hi), vals = kept.map((i) => i.v);
  const wsum = kept.reduce((s, i) => s + i.w, 0);
  return {
    value: wMedian(kept), median: median(vals), mean: vals.reduce((s, v) => s + v, 0) / vals.length,
    wmean: kept.reduce((s, i) => s + i.v * i.w, 0) / wsum, min: Math.min(...vals), max: Math.max(...vals),
    count: kept.length, sold: kept.filter((i) => i.kind === "sold").length, lo, hi,
  };
}
function evaluate(set) {
  const offers = (set.offers || []).filter((o) => isFinite(o.price) && o.date);
  const dates = [...new Set(offers.map((o) => o.date))].sort();
  const series = dates.map((d) => ({ date: d, ...valueAt(offers, d) }));
  const latest = series.length ? series[series.length - 1] : null;
  const qty = set.quantity || 1, invested = (set.purchasePrice || 0) * qty;
  const current = latest ? latest.value * qty : null;
  const gain = current == null ? null : current - invested;
  return { offers, series, latest, invested, current, gain, gainPct: current == null || !invested ? null : (gain / invested) * 100 };
}

// ================================================================ Speicher
// Sets und Figuren-Codes: localStorage (klein, als JSON). Fotos: IndexedDB (Bilder als Blob).
const store = {
  sets: [], figs: [],
  load() {
    try { this.sets = JSON.parse(localStorage.getItem("sd.sets") || "[]"); } catch (_) { this.sets = []; }
    try { this.figs = JSON.parse(localStorage.getItem("sd.figs") || "[]"); } catch (_) { this.figs = []; }
  },
  persist() {
    try {
      localStorage.setItem("sd.sets", JSON.stringify(this.sets));
      localStorage.setItem("sd.figs", JSON.stringify(this.figs));
    } catch (_) { toast("Speichern hat nicht geklappt: Der Speicher ist voll."); }
  },
  saveSet(set) { const i = this.sets.findIndex((s) => s.id === set.id); if (i >= 0) this.sets[i] = set; else this.sets.push(set); this.persist(); render(); },
  removeSet(id) { this.sets = this.sets.filter((s) => s.id !== id); this.persist(); photos.del(id); render(); },
  saveFig(fig) { const i = this.figs.findIndex((f) => f.id === fig.id); if (i >= 0) this.figs[i] = fig; else this.figs.push(fig); this.persist(); render(); },
  removeFig(id) { this.figs = this.figs.filter((f) => f.id !== id); this.persist(); render(); },
};
const getSet = (id) => store.sets.find((s) => s.id === id);

const photos = {
  db: null, urls: new Map(),
  open() {
    return (this.db ||= new Promise((res, rej) => {
      const r = indexedDB.open("steindepot", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("photos");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction("photos", mode), req = fn(t.objectStore("photos"));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  },
  async put(id, blob) { await this.tx("readwrite", (s) => s.put(blob, id)); this.forget(id); },
  async del(id) { try { await this.tx("readwrite", (s) => s.delete(id)); } catch (_) {} this.forget(id); },
  async get(id) { try { return await this.tx("readonly", (s) => s.get(id)); } catch (_) { return null; } },
  forget(id) { const u = this.urls.get(id); if (u) URL.revokeObjectURL(u); this.urls.delete(id); },
  // Bilder in der Seite nachladen: <img data-photo="id">
  async fill(root) {
    for (const img of root.querySelectorAll("img[data-photo]")) {
      const id = img.dataset.photo;
      if (!this.urls.has(id)) { const b = await this.get(id); if (b) this.urls.set(id, URL.createObjectURL(b)); }
      const u = this.urls.get(id);
      if (u) img.src = u; else img.hidden = true;
    }
  },
};
function shrinkImage(file, max = 1200) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
    img.src = url;
  });
}

// ================================================================ Set-Katalog (Rebrickable)
const catalog = { data: null, failed: false };
fetch("catalog.json").then((r) => (r.ok ? r.json() : Promise.reject())).then((c) => { catalog.data = c; if ($("#set-dialog").open) updateLookup(); }).catch(() => { catalog.failed = true; });
function lookupSet(num) {
  const n = String(num || "").trim();
  if (!catalog.data || !/^[0-9A-Za-z]+(-\d+)?$/.test(n)) return null;
  const key = /-\d+$/.test(n) ? n : n + "-1", e = catalog.data.sets[key];
  return e ? { name: e[0], year: e[1] || null, theme: catalog.data.themes[e[2]] || "", parts: e[3] || 0 } : null;
}

// ================================================================ Ansichten
const ui = { query: "", sort: "number", confirmDelete: false, editId: null };
const route = () => location.hash.slice(1);
function render() {
  const r = route(), view = $("#view");
  if (r === "figuren") view.innerHTML = figsView();
  else if (r === "daten") view.innerHTML = dataView();
  else if (r.startsWith("set-") && getSet(r.slice(4))) view.innerHTML = detailView(getSet(r.slice(4)));
  else view.innerHTML = overviewView();
  view.style.display = "grid"; view.style.gap = "16px";
  photos.fill(view);
}
const photoImg = (set, cls) => (set.hasPhoto ? `<img class="${cls}" data-photo="${esc(set.id)}" alt="">` : `<span class="${cls}" aria-hidden="true"></span>`);

function overviewView() {
  const all = store.sets.map((set) => ({ set, ev: evaluate(set) }));
  let inv = 0, valuedInv = 0, cur = 0, units = 0;
  for (const r of all) { inv += r.ev.invested; units += r.set.quantity || 1; if (r.ev.current != null) { cur += r.ev.current; valuedInv += r.ev.invested; } }
  const gain = valuedInv ? cur - valuedInv : null, gainPct = gain == null ? null : (gain / valuedInv) * 100;
  const best = all.filter((r) => r.ev.gainPct != null).sort((a, b) => b.ev.gainPct - a.ev.gainPct)[0];
  if (!all.length) return `<div class="panel empty"><h2>Noch keine Sets im Depot</h2><p class="muted">Trag dein erstes Set ein oder hol unter „Daten“ deine Sets aus dem alten Steindepot.</p><div class="actions"><button class="btn primary" data-action="add">+ Erstes Set</button><a class="btn" href="#daten">Daten importieren</a></div></div>`;
  const q = ui.query.trim().toLowerCase();
  const sorters = {
    number: (a, b) => String(a.set.setNumber).localeCompare(String(b.set.setNumber), "de", { numeric: true }),
    gainPct: (a, b) => (b.ev.gainPct ?? -Infinity) - (a.ev.gainPct ?? -Infinity),
    value: (a, b) => (b.ev.current ?? -1) - (a.ev.current ?? -1),
  };
  const rows = all.filter((r) => !q || (r.set.setNumber + " " + (r.set.name || "")).toLowerCase().includes(q)).sort(sorters[ui.sort]);
  return `
    <section class="kpis">
      <div class="kpi"><span class="label">Investiert</span><span class="value">${eur(inv)}</span><span class="sub">${units} ${units === 1 ? "Set" : "Sets"}</span></div>
      <div class="kpi"><span class="label">Marktwert</span><span class="value">${valuedInv ? eur(cur) : "–"}</span><span class="sub">${all.filter((r) => r.ev.current == null).length || "alle"} ${all.some((r) => r.ev.current == null) ? "ohne Preis" : "bewertet"}</span></div>
      <div class="kpi ${trendClass(gain)}"><span class="label">Wertentwicklung</span><span class="value">${eurSigned(gain)}</span><span class="sub">${pct(gainPct)}</span></div>
      <div class="kpi"><span class="label">Bestes Set</span><span class="value">${best ? esc(best.set.setNumber) : "–"}</span><span class="sub">${best ? esc(best.set.name || "") + " " + pct(best.ev.gainPct) : "noch keine Preise"}</span></div>
    </section>
    ${depotPanel(all)}
    <div class="toolbar">
      <input class="search" id="search" type="search" placeholder="Set-Nummer oder Name suchen" value="${esc(ui.query)}" aria-label="Sets durchsuchen">
      <select id="sort" aria-label="Sortieren">
        <option value="number"${ui.sort === "number" ? " selected" : ""}>nach Set-Nummer</option>
        <option value="gainPct"${ui.sort === "gainPct" ? " selected" : ""}>nach Entwicklung</option>
        <option value="value"${ui.sort === "value" ? " selected" : ""}>nach Wert</option>
      </select>
      ${priceApi.url ? `<button class="btn" data-action="prices-all"${priceApi.busy ? " disabled" : ""}>${priceApi.busy ? "Preise werden geholt …" : "eBay-Preise für alle holen"}</button>` : ""}
    </div>
    <div class="panel scroll"><table>
      <thead><tr><th>Set</th><th class="num">Kaufpreis</th><th class="num hide-sm">Marktwert/Stk.</th><th class="num">Entwicklung</th></tr></thead>
      <tbody>${rows.map(({ set, ev }) => `<tr class="row" tabindex="0" data-open="${esc(set.id)}">
        <td><div class="setcell">${photoImg(set, "thumb")}<div><span class="setno">${esc(set.setNumber)}</span>${set.condition === "used" ? '<span class="chip">gebraucht</span>' : ""}<span class="setname">${esc(set.name || "ohne Namen")}</span></div></div></td>
        <td class="num">${eur(set.purchasePrice)}${set.quantity > 1 ? `<span class="gain-abs">× ${esc(set.quantity)}</span>` : ""}</td>
        <td class="num hide-sm">${ev.latest ? eur(ev.latest.value) : "–"}${ev.latest ? `<span class="gain-abs">${esc(fmtDate(ev.latest.date))}</span>` : ""}</td>
        <td class="num"><span class="pill ${trendClass(ev.gain)}">${ev.gain == null ? "kein Preis" : pct(ev.gainPct)}</span>${ev.gain == null ? "" : `<span class="gain-abs">${eurSigned(ev.gain)}</span>`}</td>
      </tr>`).join("") || `<tr><td colspan="4" class="muted">Kein Set passt zu „${esc(ui.query)}“.</td></tr>`}</tbody>
    </table></div>
    <p class="small muted">Marktwert = gewichteter Median der Preise der letzten ${WINDOW_DAYS} Tage inkl. Versand. Verkaufspreise zählen voll, Shop-Preise zu 80 %, Marktplatz-Angebote zu 60 %, ältere Preise weniger.</p>`;
}

// Liniendiagramm: pts = [{date, value}], lines = waagrechte oder gestufte Vergleichslinien
function lineChart(pts, { ref = [], step = null, label = "" } = {}) {
  const avail = Math.min(1080, document.documentElement.clientWidth) - 32;
  const W = Math.round(Math.max(300, Math.min(1040, avail - 34))), H = W < 480 ? 210 : 250, L = 62, R = 16, T = 16, B = 28;
  const vals = pts.map((p) => p.value).concat(ref.map((r) => r.v), step ? step.map((p) => p.v) : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) { lo *= 0.9; hi *= 1.1; }
  const pad = (hi - lo) * 0.12; lo = Math.max(0, lo - pad); hi += pad;
  const t0 = new Date(pts[0].date).getTime(), t1 = new Date(pts[pts.length - 1].date).getTime();
  const x = (d) => (t1 === t0 ? L + (W - L - R) / 2 : L + ((new Date(d).getTime() - t0) / (t1 - t0)) * (W - L - R));
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const money = (v) => (hi < 100 ? eur(v) : eur0Fmt.format(v));
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  const line = pts.map((p) => `${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  let stepPts = "";
  if (step) step.forEach((p, i) => { const px = x(p.date).toFixed(1); stepPts += i ? ` ${px},${y(step[i - 1].v).toFixed(1)} ${px},${y(p.v).toFixed(1)}` : `${px},${y(p.v).toFixed(1)}`; });
  const last = pts[pts.length - 1];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`).join("")}</g>
    ${pts.length > 1 ? `<polygon class="area" points="${x(pts[0].date).toFixed(1)},${H - B} ${line} ${x(last.date).toFixed(1)},${H - B}"/>` : ""}
    ${ref.map((r) => `<line class="${r.cls}" x1="${L}" x2="${W - R}" y1="${y(r.v).toFixed(1)}" y2="${y(r.v).toFixed(1)}"/>`).join("")}
    ${step ? `<polyline class="buy" points="${stepPts}"/>` : ""}
    ${ticks.map((v) => `<text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(money(v))}</text>`).join("")}
    <polyline class="line" points="${line}"/>
    ${pts.map((p, i) => `<circle class="dot${i === pts.length - 1 ? " last" : ""}" cx="${x(p.date).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="4"><title>${esc(fmtDate(p.date))}: ${esc(eur(p.value))}</title></circle>`).join("")}
    <text class="strong" x="${(x(last.date) - 8).toFixed(1)}" y="${(y(last.value) - 10).toFixed(1)}" text-anchor="end">${esc(money(last.value))}</text>
    <text x="${L}" y="${H - 8}">${esc(fmtDate(pts[0].date))}</text>${pts.length > 1 ? `<text x="${W - R}" y="${H - 8}" text-anchor="end">${esc(fmtDate(last.date))}</text>` : ""}
  </svg>`;
}

// Depotverlauf: jedes Set mit seinem letzten bekannten Marktwert, ohne Preis mit dem Kaufpreis
function depotPanel(all) {
  const dates = [...new Set(all.flatMap((r) => r.ev.series.filter((p) => p.value != null).map((p) => p.date)))].sort();
  if (!dates.length) return "";
  const pts = dates.map((d) => {
    let value = 0, inv = 0;
    for (const r of all) {
      if (r.set.purchaseDate && r.set.purchaseDate > d) continue;
      const qty = r.set.quantity || 1;
      inv += (r.set.purchasePrice || 0) * qty;
      let last = null;
      for (const p of r.ev.series) if (p.date <= d && p.value != null) last = p;
      value += (last ? last.value : r.set.purchasePrice || 0) * qty;
    }
    return { date: d, value, inv };
  });
  const last = pts[pts.length - 1], gp = last.inv ? ((last.value - last.inv) / last.inv) * 100 : null;
  return `<section class="panel"><div class="panel-body">
    <div class="panel-head"><h2>Depotverlauf: ${esc(eur(last.value))}, ${esc(pct(gp))} gegenüber deinem Einsatz</h2></div>
    ${lineChart(pts, { step: pts.map((p) => ({ date: p.date, v: p.inv })), label: "Depotwert im Zeitverlauf" })}
    <div class="legend"><span><i class="l-line"></i>Depotwert</span><span><i class="l-buy"></i>Einsatz (Summe der Kaufpreise)</span></div>
  </div></section>`;
}

function detailView(set) {
  const ev = evaluate(set), L = ev.latest;
  const byDate = {};
  for (const o of ev.offers) (byDate[o.date] ||= []).push(o);
  const dates = Object.keys(byDate).sort().reverse();
  const pts = ev.series.filter((p) => p.value != null);
  return `
    <div><a class="btn ghost" href="#">← Zur Übersicht</a></div>
    <div class="detail-top">
      ${set.hasPhoto ? `<img class="detail-photo" data-photo="${esc(set.id)}" alt="Foto von Set ${esc(set.setNumber)}">` : ""}
      <div class="detail-head">
        <h1>${esc(set.setNumber)} ${esc(set.name || "")}</h1>
        <div class="meta">${set.theme ? `<span>${esc(set.theme)}</span>` : ""}${set.year ? `<span>${esc(set.year)}</span>` : ""}${set.parts ? `<span>${esc(Number(set.parts).toLocaleString("de-DE"))} Teile</span>` : ""}</div>
        <div class="meta"><span>${set.condition === "used" ? "Gebraucht" : "Neu, versiegelt"}</span><span>${esc(set.quantity || 1)} Stk.</span>${set.purchaseDate ? `<span>gekauft am ${esc(fmtDate(set.purchaseDate))}</span>` : ""}</div>
        ${set.notes ? `<p class="muted small" style="margin:0">${esc(set.notes)}</p>` : ""}
        <div class="actions">${priceApi.url ? `<button class="btn primary" data-action="prices-one"${priceApi.busy ? " disabled" : ""}>${priceApi.busy ? "Suche läuft …" : "eBay-Preise holen"}</button>` : ""}<button class="btn" data-action="edit">Bearbeiten</button><button class="btn danger" data-action="ask-delete">Löschen</button></div>
      </div>
    </div>
    ${ui.confirmDelete ? `<div class="confirm" role="alert"><span>Set ${esc(set.setNumber)} mit allen Angeboten löschen?</span><span class="actions"><button class="btn danger solid" data-action="delete">Ja, löschen</button><button class="btn" data-action="cancel-delete">Abbrechen</button></span></div>` : ""}
    <section class="kpis">
      <div class="kpi"><span class="label">Kaufpreis</span><span class="value">${eur(ev.invested)}</span><span class="sub">${set.rrp ? esc(vsRrp(set.purchasePrice, set.rrp)) : `${eur(set.purchasePrice)} pro Stück`}</span></div>
      <div class="kpi"><span class="label">Marktwert</span><span class="value">${ev.current == null ? "–" : eur(ev.current)}</span><span class="sub">${L ? `${eur(L.value)} pro Stück` : "noch keine Angebote"}</span></div>
      <div class="kpi ${trendClass(ev.gain)}"><span class="label">Wertentwicklung</span><span class="value">${eurSigned(ev.gain)}</span><span class="sub">${pct(ev.gainPct)}</span></div>
      <div class="kpi"><span class="label">Preisspanne</span><span class="value" style="font-size:1.1rem">${L ? `${eur(L.min)} – ${eur(L.max)}` : "–"}</span><span class="sub">${L ? `${L.count} Preise, ${L.sold} verkauft` : "–"}</span></div>
    </section>
    <div class="grid-2">
      <section class="panel"><div class="panel-body">
        <h2>Wertverlauf</h2>
        ${pts.length ? lineChart(pts, { ref: [{ v: set.purchasePrice || 0, cls: "buy" }].concat(set.rrp ? [{ v: set.rrp, cls: "rrp" }] : []), label: "Marktwert pro Stück" }) + `<div class="legend"><span><i class="l-line"></i>Marktwert/Stk.</span><span><i class="l-buy"></i>Kaufpreis</span>${set.rrp ? '<span><i class="l-rrp"></i>UVP</span>' : ""}</div>` : `<p class="muted">Trag das erste Angebot ein, dann erscheint hier der Verlauf.</p>`}
        ${L ? `<p class="small muted">Gewichteter Median ${eur(L.value)} · Median ${eur(L.median)} · Durchschnitt ${eur(L.mean)}</p>` : ""}
      </div></section>
      <section class="panel"><div class="panel-body">
        <h2>Angebot erfassen</h2>
        <form class="offer-form" id="offer-form" novalidate>
          <label class="field">Quelle<select id="o-source">${SOURCES.map((s) => `<option>${esc(s)}</option>`).join("")}</select></label>
          <label class="field">Datum<input id="o-date" type="date" value="${today()}"></label>
          <label class="field">Preis (€)*<input id="o-price" inputmode="decimal" placeholder="z. B. 34,90" autocomplete="off"></label>
          <label class="field">Versand (€)<input id="o-ship" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>
          <label class="field full">Link <span class="hint">(optional)</span><input id="o-url" type="url" placeholder="https://…"></label>
          <div class="error-text full" id="offer-error" role="alert"></div>
          <div class="full"><button class="btn primary" type="submit">Angebot speichern</button></div>
        </form>
      </div></section>
    </div>
    <section class="panel"><div class="panel-body">
      <div class="panel-head"><h2>Erfasste Angebote</h2><span class="small muted">${ev.offers.length} insgesamt</span></div>
      ${dates.length ? `<div class="scroll"><table><thead><tr><th>Quelle</th><th class="num">Preis</th><th class="num hide-sm">Versand</th><th class="num">Gesamt</th><th></th></tr></thead><tbody>
        ${dates.map((d) => { const v = valueAt(ev.offers, d); return `<tr class="offer-date"><td colspan="5">${esc(fmtDate(d))}</td></tr>` + byDate[d].map((o) => {
          const tot = o.price + (o.shipping || 0), out = v && (tot < v.lo || tot > v.hi), url = safeUrl(o.url);
          return `<tr class="${out ? "outlier" : ""}"><td>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(o.source)}</a>` : esc(o.source)}<span class="chip">${KIND_LABEL[offerKind(o)]}</span>${out ? '<span class="chip">Ausreißer</span>' : ""}</td>
            <td class="num">${eur(o.price)}</td><td class="num hide-sm">${eur(o.shipping || 0)}</td><td class="num"><b>${eur(tot)}</b></td>
            <td class="num"><button class="btn ghost" data-del-offer="${esc(o.id)}" aria-label="Angebot entfernen">✕</button></td></tr>`; }).join(""); }).join("")}
      </tbody></table></div>` : `<p class="muted">Noch keine Angebote erfasst.</p>`}
    </div></section>`;
}

// ================================================================ Set-Dialog
const dlg = $("#set-dialog");
const form = { photoBlob: null, removePhoto: false, autoName: null, preview: null };
function openSetDialog(set) {
  ui.editId = set ? set.id : null;
  $("#set-dialog-title").textContent = set ? "Set bearbeiten" : "Set hinzufügen";
  $("#f-number").value = set ? set.setNumber : "";
  $("#f-name").value = set ? set.name || "" : "";
  $("#f-price").value = set ? String(set.purchasePrice).replace(".", ",") : "";
  $("#f-rrp").value = set && set.rrp != null ? String(set.rrp).replace(".", ",") : "";
  $("#f-qty").value = set ? set.quantity || 1 : 1;
  $("#f-date").value = set ? set.purchaseDate || "" : "";
  $("#f-cond").value = set ? set.condition || "new" : "new";
  $("#f-notes").value = set ? set.notes || "" : "";
  $("#set-form-error").textContent = "";
  form.photoBlob = null; form.removePhoto = false; form.autoName = set ? null : "";
  showPreview(null);
  if (set && set.hasPhoto) photos.get(set.id).then((b) => b && showPreview(URL.createObjectURL(b)));
  updateLookup();
  dlg.showModal();
}
function showPreview(src) {
  if (form.preview && form.preview.startsWith("blob:")) URL.revokeObjectURL(form.preview);
  form.preview = src;
  const img = $("#f-photo-preview");
  img.hidden = !src; if (src) img.src = src; else img.removeAttribute("src");
  $("#f-photo-remove").hidden = !src;
}
function updateLookup() {
  const box = $("#f-lookup"), num = $("#f-number").value.trim();
  if (!num) { box.hidden = true; return; }
  box.hidden = false;
  if (!catalog.data) { box.className = "lookup"; box.textContent = catalog.failed ? "Set-Katalog nicht verfügbar. Trag den Namen selbst ein." : "Set-Katalog wird geladen …"; return; }
  const hit = lookupSet(num);
  if (!hit) { box.className = "lookup"; box.textContent = `Set ${num} steht nicht im Katalog.`; return; }
  box.className = "lookup found";
  box.innerHTML = `<b>${esc(hit.name)}</b> · ${esc(hit.theme)} · ${esc(hit.year)} · ${esc(hit.parts.toLocaleString("de-DE"))} Teile`;
  const n = $("#f-name");
  if (form.autoName !== null && (!n.value.trim() || n.value === form.autoName)) { n.value = hit.name; form.autoName = hit.name; }
}
$("#f-number").addEventListener("input", () => { if (form.autoName === null) form.autoName = $("#f-name").value; updateLookup(); });
async function takePhoto(e) {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { form.photoBlob = await shrinkImage(f); form.removePhoto = false; showPreview(URL.createObjectURL(form.photoBlob)); }
  catch (_) { $("#set-form-error").textContent = "Dieses Bild konnte nicht gelesen werden."; }
}
$("#f-photo-cam").addEventListener("change", takePhoto);
$("#f-photo-gal").addEventListener("change", takePhoto);
$("#f-photo-remove").addEventListener("click", () => { form.photoBlob = null; form.removePhoto = true; showPreview(null); });
$("#set-cancel").addEventListener("click", () => dlg.close());
$("#set-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#set-form-error"), number = $("#f-number").value.trim(), price = parseNum($("#f-price").value), qty = parseInt($("#f-qty").value, 10);
  const rrpRaw = $("#f-rrp").value.trim(), rrp = rrpRaw ? parseNum(rrpRaw) : null;
  if (!number) { err.textContent = "Bitte gib die Set-Nummer ein."; return; }
  if (!isFinite(price) || price < 0) { err.textContent = "Bitte gib den Kaufpreis als Zahl ein, z. B. 649,99."; return; }
  if (rrpRaw && (!isFinite(rrp) || rrp <= 0)) { err.textContent = "Bitte gib die UVP als Zahl ein oder lass das Feld leer."; return; }
  if (!Number.isInteger(qty) || qty < 1) { err.textContent = "Die Anzahl muss mindestens 1 sein."; return; }
  const ex = ui.editId ? getSet(ui.editId) : null;
  const set = { ...(ex || {}), id: ex ? ex.id : uid(), setNumber: number, name: $("#f-name").value.trim(),
    purchasePrice: Math.round(price * 100) / 100, rrp: rrp == null ? null : Math.round(rrp * 100) / 100, quantity: qty,
    purchaseDate: $("#f-date").value || null, condition: $("#f-cond").value, notes: $("#f-notes").value.trim(),
    offers: ex ? ex.offers || [] : [], createdAt: ex ? ex.createdAt : new Date().toISOString() };
  const hit = lookupSet(number);
  if (hit) Object.assign(set, { theme: hit.theme, year: hit.year, parts: hit.parts });
  try {
    if (form.photoBlob) { await photos.put(set.id, form.photoBlob); set.hasPhoto = true; }
    else if (form.removePhoto) { await photos.del(set.id); set.hasPhoto = false; }
  } catch (_) { err.textContent = "Das Foto konnte nicht gespeichert werden."; return; }
  store.saveSet(set);
  dlg.close();
  toast(ex ? "Änderungen gespeichert" : `Set ${number} hinzugefügt`);
  if (!ex) location.hash = "set-" + set.id;
});

// ================================================================ Minifiguren-Scanner
// Sammelfiguren in Pappboxen (seit 2023) tragen einen Data-Matrix-Code. LEGO veröffentlicht keine
// Zuordnung Code → Figur, darum lernt die App sie: scannen, Box öffnen, Figur eintragen.
const figs = { scan: null, lastSeries: "" };
const figId = (code) => "c_" + String(code).replace(/[^0-9A-Za-z]/g, "_").slice(0, 120);
const figByCode = (code) => store.figs.find((f) => f.code === code) || null;
function learnFig(code, series, figure) {
  const ex = figByCode(code), hits = ex ? ex.hits.map((h) => ({ ...h })) : [];
  const h = hits.find((x) => x.figure.toLowerCase() === figure.toLowerCase());
  if (h) h.count++; else hits.push({ figure, count: 1 });
  figs.lastSeries = series;
  store.saveFig({ id: figId(code), code, series, hits, updatedAt: new Date().toISOString() });
}

// Code lesen: Android-Chrome hat einen eingebauten Barcode-Leser (BarcodeDetector).
// Fehlt er, lädt die App beim ersten Bedarf die freie Bibliothek ZXing.
let detector = null, zxingP = null;
async function getDetector() {
  if (detector !== null) return detector;
  try {
    if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("data_matrix"))
      return (detector = new BarcodeDetector({ formats: ["data_matrix", "qr_code"] }));
  } catch (_) {}
  return (detector = false);
}
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  return (zxingP ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js";
    s.onload = () => (window.ZXing ? res(window.ZXing) : rej(new Error("zxing")));
    s.onerror = () => { zxingP = null; rej(new Error("zxing")); };
    document.head.appendChild(s);
  }));
}
async function decodeWithZXing(source, W, H) {
  const Z = await loadZXing(), hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.DATA_MATRIX, Z.BarcodeFormat.QR_CODE]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const reader = new Z.MultiFormatReader(); reader.setHints(hints);
  const c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
  for (const [fx, fy, fs] of [[0, 0, 1], [0.27, 0.22, 0.46], [0.2, 0.2, 0.6], [0, 0, 0.55], [0.45, 0, 0.55], [0, 0.45, 0.55], [0.45, 0.45, 0.55]]) {
    const sw = W * fs, sh = H * fs, k = Math.min(1, 1200 / Math.max(sw, sh));
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    ctx.drawImage(source, W * fx, H * fy, sw, sh, 0, 0, c.width, c.height);
    const px = ctx.getImageData(0, 0, c.width, c.height).data, gray = new Uint8ClampedArray(c.width * c.height);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
    try { return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(gray, c.width, c.height)))).getText(); } catch (_) {}
  }
  return null;
}
async function decodeSource(source, W, H) {
  const d = await getDetector();
  if (d) { try { const r = await d.detect(source); if (r.length) return r[0].rawValue; } catch (_) {} return null; }
  return decodeWithZXing(source, W, H);
}

const scan = { stream: null, timer: null, busy: false };
async function startScanner() {
  const sd = $("#scan-dialog");
  sd.showModal();
  $("#scan-hint").textContent = "Halte den kleinen quadratischen Code in den Rahmen";
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    const v = $("#scan-video"); v.srcObject = scan.stream; await v.play();
    const live = await getDetector();
    scan.timer = setInterval(async () => {
      if (scan.busy || !v.videoWidth) return;
      scan.busy = true;
      try { const code = await decodeSource(v, v.videoWidth, v.videoHeight); if (code) gotCode(code); }
      catch (_) { $("#scan-hint").textContent = "Der Code-Leser konnte nicht geladen werden. Nimm ein Foto oder gib den Code von Hand ein."; }
      scan.busy = false;
    }, live ? 250 : 900);
  } catch (_) {
    $("#scan-hint").textContent = "Kein Zugriff auf die Kamera. Erlaube ihn in den Einstellungen oder nimm unten ein Foto.";
  }
}
function stopScanner() {
  clearInterval(scan.timer); scan.timer = null;
  if (scan.stream) { scan.stream.getTracks().forEach((t) => t.stop()); scan.stream = null; }
  const sd = $("#scan-dialog"); if (sd.open) sd.close();
}
function gotCode(code) {
  stopScanner();
  if (navigator.vibrate) navigator.vibrate(60);
  figs.scan = { state: "done", code: String(code).trim() };
  if (route() !== "figuren") location.hash = "figuren"; else render();
}
$("#scan-close").addEventListener("click", stopScanner);
$("#scan-dialog").addEventListener("cancel", stopScanner);
$("#scan-photo").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f) return;
  $("#scan-hint").textContent = "Foto wird ausgewertet …";
  try {
    const img = await createImageBitmap(f), code = await decodeSource(img, img.width, img.height);
    if (code) gotCode(code); else $("#scan-hint").textContent = "Kein Code gefunden. Geh näher ran und achte auf ein scharfes Foto.";
  } catch (_) { $("#scan-hint").textContent = "Das Foto konnte nicht ausgewertet werden."; }
});

function figsView() {
  const s = figs.scan;
  const seriesList = [...new Set(store.figs.map((f) => f.series).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  let result = "";
  if (s) {
    const entry = figByCode(s.code), hits = entry ? [...entry.hits].sort((a, b) => b.count - a.count) : [];
    const num = (s.code.match(/\d{7}/) || [])[0];
    result = `<section class="panel"><div class="panel-body">
      <div class="small muted">Gelesener Code: <code>${esc(s.code)}</code>${num ? ` · Figurnummer vermutlich ${esc(num)}` : ""}</div>
      ${hits.length ? `<div><span class="small muted">In der Box ist</span><h2 class="fig-hit">${esc(hits[0].figure)}</h2><p class="muted" style="margin:4px 0 0">${entry.series ? esc(entry.series) + " · " : ""}${hits[0].count}× bestätigt</p></div>
        ${hits.length > 1 ? `<div class="note bad">Dieser Code wurde schon verschiedenen Figuren zugeordnet: ${hits.map((h) => `${esc(h.figure)} (${h.count}×)`).join(", ")}. Vermutlich ein kurzer Code ohne Figurnummer, das Ergebnis ist unsicher.</div>` : ""}`
      : `<div><h2>Unbekannter Code</h2><p class="muted" style="margin:4px 0 0">Öffne die Box und trag ein, welche Figur drin war. Beim nächsten Mal erkennt die App den Code.</p></div>`}
      <form class="learn" id="fig-learn" novalidate>
        ${hits.length ? `<div class="full actions"><button class="btn primary" type="button" data-action="fig-confirm">Stimmt, bestätigen</button><span class="small muted">oder eine andere Figur eintragen</span></div>` : ""}
        <label class="field">Serie<input id="fl-series" list="fl-series-list" value="${esc((entry && entry.series) || figs.lastSeries)}" placeholder="z. B. Serie 27" autocomplete="off"></label>
        <label class="field">Figur*<input id="fl-figure" placeholder="z. B. Wolf-Kostüm" autocomplete="off"></label>
        <datalist id="fl-series-list">${seriesList.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <div class="error-text full" id="fl-error" role="alert"></div>
        <div class="full"><button class="btn${hits.length ? "" : " primary"}" type="submit">${hits.length ? "Andere Figur war drin" : "Zuordnung speichern"}</button></div>
      </form>
    </div></section>`;
  }
  const rows = [...store.figs].sort((a, b) => (a.series || "").localeCompare(b.series || "", "de", { numeric: true }));
  return `
    <div><a class="btn ghost" href="#">← Zur Übersicht</a></div>
    <section class="panel"><div class="panel-body">
      <h1>Minifiguren-Scanner</h1>
      <p class="muted" style="margin:0">Scanne den kleinen quadratischen Code neben dem Strichcode auf der Box. Das geht bei Sammelfiguren in Pappboxen (seit 2023). Alte Tüten haben keinen lesbaren Code.</p>
      <div class="big-actions">
        <button class="btn primary" data-action="fig-scan">Kamera öffnen und scannen</button>
        <form id="fig-manual" novalidate><input id="fm-code" placeholder="oder Code von Hand eingeben" autocomplete="off" aria-label="Code von Hand eingeben"><button class="btn" type="submit">Nachschlagen</button></form>
      </div>
    </div></section>
    ${result}
    <section class="panel"><div class="panel-body">
      <div class="panel-head"><h2>Deine Code-Liste</h2><span class="small muted">${rows.length} ${rows.length === 1 ? "Code" : "Codes"}</span></div>
      ${rows.length ? `<div class="scroll"><table><thead><tr><th>Serie</th><th>Figur</th><th class="hide-sm">Code</th><th class="num">Bestätigt</th><th></th></tr></thead><tbody>
        ${rows.map((f) => { const hs = [...f.hits].sort((a, b) => b.count - a.count), n = hs.reduce((t, h) => t + h.count, 0);
          return `<tr><td>${esc(f.series || "–")}</td><td>${esc(hs[0] ? hs[0].figure : "–")}${hs.length > 1 ? '<span class="chip">mehrdeutig</span>' : ""}</td><td class="hide-sm"><code>${esc(String(f.code).slice(0, 40))}</code></td><td class="num">${n}×</td><td class="num"><button class="btn ghost" data-del-fig="${esc(f.id)}" aria-label="Zuordnung entfernen">✕</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<p class="muted">Noch keine Codes gespeichert.</p>`}
      <p class="small muted">LEGO veröffentlicht keine Liste der Codes. Boxen aus Europa und Nordamerika haben für dieselbe Figur unterschiedliche Codes.</p>
    </div></section>`;
}

// ================================================================ eBay-Preise über den eigenen Preisdienst
// Die App fragt deinen Cloudflare Worker, der Worker fragt eBay. So bleiben die eBay-Schlüssel geheim.
const priceApi = {
  get url() { try { return localStorage.getItem("sd.priceApi") || ""; } catch (_) { return ""; } },
  set url(v) { try { localStorage.setItem("sd.priceApi", v); } catch (_) {} },
  busy: false,
};
// Aus allen Treffern die bis zu 8 Angebote nehmen, die dem Median am nächsten liegen
function pickOffers(items) {
  const tot = items.map((i) => ({ ...i, total: i.price + (i.shipping || 0) })).filter((i) => i.total > 0);
  if (!tot.length) return [];
  const m = median(tot.map((i) => i.total));
  return tot.filter((i) => i.total >= m * 0.5 && i.total <= m * 2).sort((a, b) => Math.abs(a.total - m) - Math.abs(b.total - m)).slice(0, 8);
}
async function fetchEbay(set) {
  const num = String(set.setNumber).replace(/-\d+$/, "");
  const r = await fetch(priceApi.url.replace(/\/$/, "") + "/?set=" + encodeURIComponent(num));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Fehler " + r.status);
  const d = today(), fresh = getSet(set.id) || set;
  const known = new Set((fresh.offers || []).filter((o) => o.date === d && o.url).map((o) => o.url));
  const add = pickOffers(Array.isArray(j.items) ? j.items : []).filter((i) => !known.has(i.url))
    .map((i) => ({ id: uid(), source: "eBay", kind: "market", via: "api", price: Math.round(i.price * 100) / 100, shipping: Math.round((i.shipping || 0) * 100) / 100, date: d, url: safeUrl(i.url) }));
  if (add.length) store.saveSet({ ...fresh, offers: [...(fresh.offers || []), ...add] });
  return add.length;
}
async function fetchPrices(sets) {
  if (priceApi.busy || !priceApi.url) return;
  priceApi.busy = true; render();
  let n = 0, fails = 0;
  for (const s of sets) {
    toast(`Suche eBay-Preise für ${s.setNumber} …`);
    try { n += await fetchEbay(s); } catch (_) { fails++; }
  }
  priceApi.busy = false; render();
  toast(fails === sets.length ? "Der Preisdienst hat nicht geantwortet. Prüf die Adresse unter „Daten“." : `${n} neue eBay-Angebote gespeichert${fails ? `, ${fails} Sets ohne Antwort` : ""}`);
}

// ================================================================ Daten: Sicherung und Import
function dataView() {
  const nPhotos = store.sets.filter((s) => s.hasPhoto).length;
  return `
    <div><a class="btn ghost" href="#">← Zur Übersicht</a></div>
    <section class="panel"><div class="panel-body">
      <h2>eBay-Preisdienst</h2>
      <p class="muted" style="margin:0">Adresse deines Cloudflare Workers. Ist sie eingetragen, kannst du aktuelle eBay-Angebote mit einem Tipp holen.</p>
      <form class="big-actions" id="api-form" novalidate><input id="api-url" type="url" placeholder="https://steindepot-preise.DEIN-NAME.workers.dev" value="${esc(priceApi.url)}" autocomplete="off" style="flex:1 1 260px"><button class="btn" type="submit">Speichern</button></form>
    </div></section>
    <section class="panel"><div class="panel-body">
      <h1>Deine Daten</h1>
      <p class="muted" style="margin:0">Alles liegt nur auf diesem Gerät: ${store.sets.length} Sets, ${nPhotos} Fotos, ${store.figs.length} Figuren-Codes. Mach ab und zu eine Sicherung, falls du das Handy wechselst oder die App löschst.</p>
      <div class="actions">
        <button class="btn primary" data-action="export">Sicherung herunterladen</button>
        <label class="btn">Sicherung oder Import laden<input id="import-file" type="file" accept="application/json,.json" hidden></label>
      </div>
      <p class="small muted" style="margin:0">Beim Laden werden Sets mit gleicher ID ersetzt, alle anderen bleiben erhalten. So kannst du auch die Import-Datei aus dem alten Steindepot einlesen.</p>
    </div></section>`;
}
async function blobToDataUrl(b) { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); }); }
async function exportData() {
  const sets = [];
  for (const s of store.sets) {
    const o = { ...s };
    if (s.hasPhoto) { const b = await photos.get(s.id); if (b) o.photo = await blobToDataUrl(b); }
    delete o.hasPhoto; sets.push(o);
  }
  const blob = new Blob([JSON.stringify({ app: "steindepot", version: 1, exportedAt: new Date().toISOString(), sets, figcodes: store.figs })], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `steindepot-sicherung-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("Sicherung gespeichert");
}
async function importData(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (_) { toast("Diese Datei ist keine Steindepot-Sicherung."); return; }
  if (!data || data.app !== "steindepot" || !Array.isArray(data.sets)) { toast("Diese Datei ist keine Steindepot-Sicherung."); return; }
  let n = 0;
  for (const raw of data.sets) {
    if (!raw || !raw.id || !raw.setNumber) continue;
    const { photo, ...s } = raw;
    s.hasPhoto = false;
    if (typeof photo === "string" && photo.startsWith("data:image/")) {
      try { await photos.put(s.id, await (await fetch(photo)).blob()); s.hasPhoto = true; } catch (_) {}
    }
    const i = store.sets.findIndex((x) => x.id === s.id);
    if (i >= 0) store.sets[i] = s; else store.sets.push(s);
    n++;
  }
  for (const f of Array.isArray(data.figcodes) ? data.figcodes : []) {
    if (!f || !f.code || !Array.isArray(f.hits)) continue;
    const i = store.figs.findIndex((x) => x.id === f.id);
    if (i >= 0) store.figs[i] = f; else store.figs.push(f);
  }
  store.persist();
  toast(`${n} ${n === 1 ? "Set" : "Sets"} geladen`);
  location.hash = "";
  render();
}

// ================================================================ Ereignisse
$("#btn-add").addEventListener("click", () => openSetDialog(null));
const view = $("#view");
view.addEventListener("input", (e) => {
  if (e.target.id === "search") { ui.query = e.target.value; const pos = e.target.selectionStart; render(); const s = $("#search"); s.focus(); s.setSelectionRange(pos, pos); }
});
view.addEventListener("change", (e) => {
  if (e.target.id === "sort") { ui.sort = e.target.value; render(); }
  if (e.target.id === "import-file" && e.target.files[0]) importData(e.target.files[0]);
});
view.addEventListener("click", (e) => {
  const row = e.target.closest("[data-open]");
  if (row) { location.hash = "set-" + row.dataset.open; return; }
  const btn = e.target.closest("button");
  if (!btn) return;
  const r = route(), set = r.startsWith("set-") ? getSet(r.slice(4)) : null, a = btn.dataset.action;
  if (a === "add") openSetDialog(null);
  else if (a === "edit" && set) openSetDialog(set);
  else if (a === "ask-delete") { ui.confirmDelete = true; render(); }
  else if (a === "cancel-delete") { ui.confirmDelete = false; render(); }
  else if (a === "delete" && set) { ui.confirmDelete = false; store.removeSet(set.id); toast(`Set ${set.setNumber} gelöscht`); location.hash = ""; }
  else if (btn.dataset.delOffer && set) { store.saveSet({ ...set, offers: set.offers.filter((o) => o.id !== btn.dataset.delOffer) }); toast("Angebot entfernt"); }
  else if (a === "fig-scan") startScanner();
  else if (a === "fig-confirm" && figs.scan) {
    const en = figByCode(figs.scan.code), top = en && [...en.hits].sort((x, y) => y.count - x.count)[0];
    if (top) { learnFig(en.code, en.series || "", top.figure); toast(`${top.figure} bestätigt`); }
  }
  else if (btn.dataset.delFig) { store.removeFig(btn.dataset.delFig); toast("Zuordnung entfernt"); }
  else if (a === "export") exportData();
  else if (a === "prices-one" && set) fetchPrices([set]);
  else if (a === "prices-all") fetchPrices([...store.sets]);
});
view.addEventListener("keydown", (e) => {
  const row = e.target.closest && e.target.closest("[data-open]");
  if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); location.hash = "set-" + row.dataset.open; }
});
view.addEventListener("submit", (e) => {
  e.preventDefault();
  const id = e.target.id;
  if (id === "api-form") {
    const v = $("#api-url").value.trim();
    if (v && !/^https:\/\//i.test(v)) { toast("Die Adresse muss mit https:// beginnen."); return; }
    priceApi.url = v; toast(v ? "Preisdienst gespeichert" : "Preisdienst entfernt"); return;
  }
  if (id === "fig-manual") { const code = $("#fm-code").value.trim(); if (code) { figs.scan = { state: "done", code }; render(); } return; }
  if (id === "fig-learn") {
    const figure = $("#fl-figure").value.trim(), series = $("#fl-series").value.trim();
    if (!figure) { $("#fl-error").textContent = "Bitte trag ein, welche Figur in der Box war."; return; }
    learnFig(figs.scan.code, series, figure); toast(`${figure} gespeichert`); return;
  }
  if (id === "offer-form") {
    const set = getSet(route().slice(4)); if (!set) return;
    const price = parseNum($("#o-price").value), shipRaw = $("#o-ship").value.trim(), shipping = shipRaw ? parseNum(shipRaw) : 0;
    const date = $("#o-date").value, url = $("#o-url").value.trim(), err = $("#offer-error");
    if (!isFinite(price) || price <= 0) { err.textContent = "Bitte gib den Preis als Zahl ein, z. B. 34,90."; return; }
    if (!isFinite(shipping) || shipping < 0) { err.textContent = "Versand bitte als Zahl eingeben oder leer lassen."; return; }
    if (!date) { err.textContent = "Bitte wähle ein Datum."; return; }
    if (url && !safeUrl(url)) { err.textContent = "Der Link muss mit https:// beginnen."; return; }
    const offer = { id: uid(), source: $("#o-source").value, price: Math.round(price * 100) / 100, shipping: Math.round(shipping * 100) / 100, date, url: url || null };
    offer.kind = offerKind(offer);
    store.saveSet({ ...set, offers: [...(set.offers || []), offer] });
    toast(`Angebot von ${offer.source} gespeichert`);
  }
});
window.addEventListener("hashchange", () => { ui.confirmDelete = false; render(); window.scrollTo(0, 0); });
let lastW = document.documentElement.clientWidth, rt;
window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { const w = document.documentElement.clientWidth; if (Math.abs(w - lastW) > 40 && document.activeElement?.id !== "search") { lastW = w; render(); } }, 200); });

// ================================================================ Installieren und Offline
let installEvent = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; $("#btn-install").hidden = false; });
$("#btn-install").addEventListener("click", async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent = null; $("#btn-install").hidden = true; });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ================================================================ Start
store.load();
render();
