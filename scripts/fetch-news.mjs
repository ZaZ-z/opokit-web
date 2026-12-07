// Novedades de Opokit Web — lee los RSS oficiales y genera novedades.json
// Fuentes oficiales, sin depender de Muse:
//  - BOE del día: https://www.boe.es/rss/boe.php
//  - SEPE noticias: https://sepe.es/HomeSepe/rssgen/RSSServlet?namePage=noticias.html&param1=HomeSepe
//  - Seguridad Social, Novedades de la página Web (RSS oficial)
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const SOURCES = [
  { id: "boe", name: "BOE", url: "https://www.boe.es/rss/boe.php" },
  { id: "sepe", name: "SEPE", url: "https://sepe.es/HomeSepe/rssgen/RSSServlet?namePage=noticias.html&param1=HomeSepe" },
  { id: "seguridad-social", name: "Seguridad Social", url: "https://www.seg-social.es/wps/wcm/connect/wss/poin_contenidos/internet/34975/?srv=cmpnt&source=library&cmpntid=601fa53b-f1d2-4180-a5e7-fe0b130e0296&WCM_Page.ResetAll=TRUE&CACHE=NONE&CONTENTCACHE=NONE&CONNECTORCACHE=NONE" },
];

const TOPICS = [
  { id: "laboral", name: "Laboral y Seguridad Social", kws: ["laboral","trabajo","trabajador","trabajadores","empleo","desempleo","paro","convenio","salario","smi","jornada","despido","erte","cotiz","seguridad social","pensiones","pensión","jubilación","prestación","subsidio","incapacidad","maternidad","lactancia","permiso retribuido","sindicato","huelga"] },
  { id: "oposiciones", name: "Oposiciones y empleo público", kws: ["oposición","oposiciones","convocatoria","plaza","plazas","empleo público","proceso selectivo","concurso-oposición","bolsa de empleo","opositor","temario","examen de acceso"] },
  { id: "administracion", name: "Administración y función pública", kws: ["administración","función pública","funcionario","funcionarios","administrativo","procedimiento administrativo","ley 39/2015","ley 40/2015","funcion publica","empleado público","empleados públicos","administración general del estado"] },
  { id: "educacion", name: "Educación", kws: ["educación","docente","profesor","profesores","colegio","universidad","lomloe","formación profesional","fp","escolar","alumnado","estudiante","becas","enseñanza"] },
  { id: "sanidad", name: "Sanidad", kws: ["sanidad","salud","sanitario","hospital","médico","enfermería","atención primaria","vacuna"] },
  { id: "justicia", name: "Justicia", kws: ["justicia","tribunal","juzgado","fiscalía","ley orgánica","código penal","código civil","sentencia","recurso de inconstitucionalidad"] },
  { id: "hacienda", name: "Hacienda y economía", kws: ["hacienda","economía","impuesto","irpf","iva","presupuesto","fiscal","tributario","deuda pública","ipc","pib"] },
  { id: "igualdad", name: "Igualdad y servicios sociales", kws: ["igualdad","mujer","género","violencia de género","discapacidad","dependencia","servicios sociales","inclusión","ingreso mínimo vital","imv","vulnerabilidad","familia","conciliación"] },
  { id: "seguridad", name: "Fuerzas y seguridad", kws: ["policía","guardia civil","fuerzas armadas","defensa","seguridad ciudadana","interior","bombero","protección civil"] },
];

const SKIP = ["anuncio de licitación","anuncio de formalización","formalización de contratos","anuncio de subasta","extracto de la resolución","anuncio de adjudicación","comunidad de regantes","convocatoria de junta","asamblea general","junta general"];
const MAX_DAYS = 7, MAX_ITEMS = 150;

const norm = (s) => (s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const strip = (s) => (s||"").replace(/<!\[CDATA\[|\]\]>/g,"").replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/\s+/g," ").trim();
function tag(xml, name){ const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`,"i")); return m ? strip(m[1]) : ""; }
function classify(text){
  const t = norm(text);
  if (SKIP.some(k => t.includes(k))) return null;
  let best = null, bestScore = 0;
  for (const topic of TOPICS){
    let score = 0;
    for (const kw of topic.kws) if (t.includes(norm(kw))) score += kw.length > 8 ? 2 : 1;
    if (score > bestScore){ bestScore = score; best = topic; }
  }
  return bestScore > 0 ? { topic: best, score: bestScore } : null;
}
async function fetchSource(src){
  const res = await fetch(src.url, { headers: { "User-Agent": "OpokitNewsBot/1.0 (Opokit Web; +https://opokit-19daa.web.app/)", "Accept": "application/rss+xml, application/xml, text/xml" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${src.id}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const text = (res.headers.get("content-type") || "").includes("ISO-8859-1") ? new TextDecoder("iso-8859-1").decode(buf) : buf.toString("utf8");
  const items = [];
  for (const m of text.matchAll(/<item>([\s\S]*?)<\/item>/gi)){
    const xml = m[1];
    const title = tag(xml, "title"), link = tag(xml, "link"), desc = tag(xml, "description");
    if (title.length < 20) continue;
    if (/^[A-ZÁÉÍÓÚÑ\s\-\.\(\)]+$/.test(title)) continue;
    const pubRaw = tag(xml, "pubDate") || tag(xml, "dc:date");
    const pub = pubRaw.replace(/\bCEST\b/, "+0200").replace(/\bCET\b/, "+0100");
    let date = pub ? new Date(pub) : null;
    // La fecha que se muestra es el día de publicación tal como viene en el
    // feed (p. ej. "Mon, 07 Dec 2026"), no el instante UTC: el BOE publica
    // a las 00:00 +0100, que en UTC es el día anterior a las 23:00.
    if (date && !isNaN(date)) {
      const months = {Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11};
      const m = pubRaw.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})/) || pubRaw.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (m && months[m[2]] !== undefined) date = new Date(Date.UTC(+m[3], months[m[2]], +m[1], 12, 0, 0));
      else if (m) date = new Date(Date.UTC(+m[1], +m[2]-1, +m[3], 12, 0, 0));
    }
    if (!title || !link || !date || isNaN(date)) continue;
    const found = classify(title + " " + desc);
    if (!found) continue;
    const { topic, score } = found;
    items.push({ id: createHash("sha1").update(link).digest("hex").slice(0,12), title, summary: desc.slice(0,220), url: link, source: src.name, sourceId: src.id, date: date.toISOString(), topic: topic.id, topicName: topic.name, _score: score });
  }
  console.log(src.id, "items clasificados:", items.length);
  return items;
}
const cutoff = Date.now() - MAX_DAYS*24*3600*1000;
let previous = [];
try { const { readFileSync } = await import("node:fs"); const prev = JSON.parse(readFileSync("novedades.json", "utf8")); if (Array.isArray(prev.items)) previous = prev.items.filter(it => it && it.url && it.date); console.log("anteriores en novedades.json:", previous.length); } catch { previous = []; }
let all = [];
for (const src of SOURCES){
  try { all.push(...await fetchSource(src)); }
  catch (e){ console.error("Error en", src.id, e.message); }
}
const seen = new Set();
all = [...all, ...previous].filter(it => { if (new Date(it.date).getTime() < cutoff || seen.has(it.url)) return false; seen.add(it.url); return true; })
  .sort((a,b) => new Date(b.date) - new Date(a.date) || b._score - a._score).slice(0, MAX_ITEMS).map(({_score, ...it}) => it);
const out = { generatedAt: new Date().toISOString(), sources: SOURCES.map(s => s.name), items: all };
writeFileSync("novedades.json", JSON.stringify(out, null, 2) + "\n", "utf8");
console.log("novedades.json:", all.length, "items");
for (const it of all) console.log("-", it.date.slice(0,10), it.topic, "|", it.source, "|", it.title.slice(0,90));
