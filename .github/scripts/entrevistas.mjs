// Agrega a promo/entrevistas.js los videos del canal que todavía no están. Lo que ya está no se toca,
// salvo la duración, que se completa si faltaba.
import { readFileSync, writeFileSync } from 'node:fs';

const CANAL = 'UCybGX0xosTSgZbLlQY0qGVg';
const ARCHIVO = 'promo/entrevistas.js';
const LISTA = /const ENTREVISTAS = (\[[\s\S]*\]);/;
const LARGO = 110;

const pedir = async (url, intentos) => {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'accept-language': 'es' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`respuesta ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= intentos) throw new Error(`${url}: ${e.message}`);
      await new Promise(ok => setTimeout(ok, 15000 * i));
    }
  }
};

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const texto = t => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => d ? String.fromCodePoint(d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTIDADES[n] ?? m).trim();
const campo = (xml, nombre) => texto(xml.match(new RegExp(`<${nombre}>([\\s\\S]*?)</${nombre}>`))?.[1] ?? '');

export const leerCanal = xml => [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
  id: campo(e, 'yt:videoId'), titulo: campo(e, 'title'), fecha: campo(e, 'published'), descripcion: campo(e, 'media:description'),
})).filter(v => /^[\w-]{11}$/.test(v.id)).sort((a, b) => b.fecha.localeCompare(a.fecha));

// "ENTREVISTA N° 10 en PALO&PALO con MARCELO GIMENEZ" → [10, 'Marcelo Gimenez']. Con otro formato, queda el título tal cual.
export const leerTitulo = titulo => {
  const m = titulo.match(/entrevista.*?\bn\s*[°ºo.]*\s*(\d+).*?\bcon\s+(.+)$/i);
  if (!m) return [null, titulo];
  const nombre = m[2].trim();
  return [Number(m[1]), nombre === nombre.toUpperCase() ? nombre.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, l => l.toUpperCase()) : nombre];
};

// Primera oración de la descripción; si es larga, se corta en una coma o en una palabra.
export const resumir = descripcion => {
  const limpio = descripcion.split('\n').map(l => l.replace(/https?:\/\/\S+|#[\p{L}\d_]+/gu, '').trim()).find(l => /\p{L}{3}/u.test(l)) ?? '';
  const oracion = limpio.replace(/\s+/g, ' ').match(/^.+?[.!?](?=\s|$)/)?.[0] ?? limpio.replace(/\s+/g, ' ');
  if (oracion.length <= LARGO) return oracion;
  const corte = oracion.slice(0, LARGO), coma = corte.lastIndexOf(',');
  return coma >= 40 ? corte.slice(0, coma) + '.' : corte.slice(0, corte.lastIndexOf(' ')).replace(/[\s,;:]+$/, '') + '…';
};

export const reloj = s => {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

// La lista pública del canal no trae la duración: se busca en la página del video y, si no, en la del canal.
const duracion = async id => {
  try {
    const s = Number((await pedir(`https://www.youtube.com/watch?v=${id}`, 1)).match(/"lengthSeconds":"(\d+)"/)?.[1]);
    if (s) return reloj(s);
  } catch (e) { console.log(e.message); }
  try {
    const html = await pedir(`https://www.youtube.com/channel/${CANAL}/videos`, 1);
    const desde = html.indexOf(`/vi/${id}/`);
    const tramo = desde < 0 ? '' : html.slice(desde, desde + 4000).split(new RegExp(`/vi/(?!${id})`))[0];
    return tramo.match(/"(?:text|simpleText)":"((?:\d+:)?\d{1,2}:\d{2})"/)?.[1] ?? '';
  } catch (e) { console.log(e.message); }
  return '';
};

const principal = async () => {
  const fuente = readFileSync(ARCHIVO, 'utf8');
  const lista = JSON.parse(fuente.match(LISTA)[1]);
  const canal = leerCanal(await pedir(`https://www.youtube.com/feeds/videos.xml?channel_id=${CANAL}`, 4));
  if (!canal.length) throw new Error('El canal respondió sin videos');
  const nuevos = canal.filter(v => !lista.some(e => e[4] === v.id))
    .map(v => { const [n, q] = leerTitulo(v.titulo); return [n, q, resumir(v.descripcion), '', v.id]; });
  const total = [...nuevos, ...lista];
  for (const e of total) if (!e[3]) e[3] = await duracion(e[4]);
  const salida = fuente.replace(LISTA, () => `const ENTREVISTAS = [\n${total.map(e => '  [' + e.map(x => JSON.stringify(x)).join(', ') + ']').join(',\n')}\n];`);
  console.log(`Videos en el canal: ${canal.length}. Nuevos: ${nuevos.length}.`);
  nuevos.forEach(e => console.log(e.join(' | ')));
  if (salida !== fuente) writeFileSync(ARCHIVO, salida);
};

if (process.argv[1]?.endsWith('entrevistas.mjs')) await principal();
