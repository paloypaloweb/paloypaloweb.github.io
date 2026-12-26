/* Palo & Palo: programa de la hoja de contenido (Extensiones > Apps Script).

   Cada materia tiene una carpeta en Drive con un archivo "Sílabo" y una carpeta por clase. El docente trabaja solo ahí.
   Una vez por hora este programa compara las carpetas con la hoja y anota lo que cambió en la pestaña Revisión.
   Nada pasa a las demás pestañas hasta que un administrador elige "Aprobar". Después se publica desde Administrar, en la web.

   Para activarlo: elegir la función "activar" y tocar Ejecutar. Se hace una sola vez. */

var CARPETA_GENERAL = 'Palo & Palo · Materias';
var REVISION = 'Revisión';
var REGISTRO = '_Registro'; // oculta: lo último aceptado y lo último rechazado de cada cosa
var COL_REVISION = ['Decisión', 'Detectado', 'Materia', 'Clase', 'Cambio', 'Detalle', 'Link', 'Clave', 'Datos'];
var DECISIONES = ['Pendiente', 'Aprobar', 'Rechazar', 'Aprobado', 'Rechazado'];

// Lo que el docente completa en el archivo Sílabo. Los títulos son los mismos en la hoja.
var CAMPOS_MATERIA = ['Objetivo general', 'Metodología', 'Forma de evaluación', 'Bibliografía'];
var CAMPOS_CLASE = ['Unidad', 'Tema', 'Objetivo', 'Contenidos', 'Actividades', 'Materiales previstos', 'Fecha', 'Hora'];
var PESTANAS_SILABO = {
  Clases: ['Clase'].concat(CAMPOS_CLASE),
  Links: ['Clase', 'Tipo', 'Nombre', 'Link'],
  Entregas: ['Clase', 'Entrega', 'Fecha límite', 'Link']
};
var AYUDA = [
  ['Sílabo de la materia', ''],
  ['Materia', 'Objetivo, metodología, evaluación y bibliografía de toda la materia.'],
  ['Clases', 'Una fila por clase. Todo lo demás se arma en función de esto.'],
  ['Links', 'Videos de YouTube, formularios y páginas. Tipo: VIDEO, PDF, PPT, DOC o LINK.'],
  ['Entregas', 'Lo que el estudiante tiene que entregar, con fecha límite y link.'],
  ['Archivos', 'No van aquí: súbelos a la carpeta de su clase (Clase 1, Clase 2…), sin subcarpetas. El nombre del archivo es el que verá el estudiante.'],
  ['Fechas', 'Como día/mes/año, por ejemplo 22/12/2026. La hora en 24 horas, por ejemplo 18:00.'],
  ['Publicación', 'Los cambios se detectan una vez por hora y aparecen en la web después de que un administrador los aprueba y los publica.'],
  ['Importante', 'No cambies el nombre de las pestañas ni los títulos de la primera fila.']
];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Palo & Palo')
    .addItem('Buscar cambios en las carpetas ahora', 'buscarCambios')
    .addItem('Activar o reparar', 'activar')
    .addToUi();
}

// Prepara la hoja, crea las carpetas y deja programada la búsqueda. Se puede repetir sin duplicar nada.
function activar() {
  conCandado(function () {
    var libro = SpreadsheetApp.getActive();
    agregarColumnas(pestana('Materias'), CAMPOS_MATERIA.concat('Carpeta de Drive'));
    agregarColumnas(pestana('Clases'), CAMPOS_CLASE);
    prepararRevision(libro);
    prepararInstrucciones(libro);
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (['buscarCambios', 'alEditar'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
    });
    ScriptApp.newTrigger('buscarCambios').timeBased().everyHours(1).create();
    ScriptApp.newTrigger('alEditar').forSpreadsheet(libro).onEdit().create();
  });
  buscarCambios();
}

// Al elegir Aprobar o Rechazar en la pestaña Revisión
function alEditar(e) {
  var h = e.range.getSheet();
  if (h.getName() === REVISION && e.range.getColumn() === 1) conCandado(aplicarDecisiones);
}

function buscarCambios() {
  conCandado(function () {
    aplicarDecisiones();
    var errores = [], propuestas = [], leidas = {};
    var registro = leerRegistro();
    filas(pestana('Materias')).forEach(function (m) {
      // Una fila a medio escribir todavía no tiene carpeta
      if (!m['Código'] || !m.Materia || !m.Docente) return;
      try {
        if (!m['Carpeta de Drive']) crearCarpeta(m, registro);
        var items = leerCarpeta(m);
        propuestas = propuestas.concat(comparar(m['Código'], items, registro));
        leidas[m['Código']] = true;
      } catch (e) {
        errores.push(m['Código'] + ': ' + e.message);
      }
    });
    anotarPropuestas(propuestas, leidas);
    // Las demás materias ya quedaron anotadas; el error le llega por correo al dueño del programa
    if (errores.length) throw new Error('No se pudo revisar la carpeta de ' + errores.join(' | '));
  });
}

// ---------- Carpetas ----------
function crearCarpeta(m, registro) {
  var codigo = m['Código'], raices = DriveApp.getFoldersByName(CARPETA_GENERAL);
  var raiz = raices.hasNext() ? raices.next() : DriveApp.createFolder(CARPETA_GENERAL);
  var carpeta = raiz.createFolder(codigo + ' · ' + m.Materia);
  var clases = filas(pestana('Clases')).filter(function (c) { return igual(c['Código'], codigo) && c.Clase; });
  for (var i = 1; i <= (parseInt(m['Total de clases'], 10) || 0); i++) {
    if (!clases.some(function (c) { return igual(c.Clase, i); })) clases.push({ Clase: String(i) });
  }
  clases.forEach(function (c) { carpeta.createFolder('Clase ' + c.Clase); });
  crearSilabo(m, clases, carpeta);
  // Lo que ya estaba en la hoja es el punto de partida: solo se propone lo que cambie desde aquí
  registro['materia|' + codigo] = { a: elegir(m, CAMPOS_MATERIA) };
  clases.forEach(function (c) { if (c._fila) registro['clase|' + codigo + '|' + c.Clase] = { a: elegir(c, CAMPOS_CLASE) }; });
  guardarRegistro(registro);
  m['Carpeta de Drive'] = carpeta.getUrl();
  escribir(pestana('Materias'), m._fila, { 'Carpeta de Drive': m['Carpeta de Drive'] });
}

function crearSilabo(m, clases, carpeta) {
  var libro = SpreadsheetApp.create('Sílabo ' + m['Código'] + ' · ' + m.Materia);
  var ayuda = libro.getSheets()[0].setName('Cómo usarlo');
  tabla(ayuda, AYUDA, [160, 700]);
  tabla(libro.insertSheet('Materia'), [['Dato', 'Texto']].concat(CAMPOS_MATERIA.map(function (c) { return [c, m[c] || '']; })), [180, 700]);
  tabla(libro.insertSheet('Clases'), [PESTANAS_SILABO.Clases].concat(clases.map(function (c) {
    return PESTANAS_SILABO.Clases.map(function (t) { return c[t] || ''; });
  })), [60, 160, 260, 260, 380, 260, 260, 100, 70]);
  tabla(libro.insertSheet('Links'), [PESTANAS_SILABO.Links], [60, 90, 300, 400]);
  tabla(libro.insertSheet('Entregas'), [PESTANAS_SILABO.Entregas], [60, 300, 120, 400]);
  DriveApp.getFileById(libro.getId()).moveTo(carpeta);
}

/* Todo lo que hay en la carpeta de una materia: { clave: { tipo, clase, datos } }.
   Los archivos se reconocen por su id, así que cambiarles el nombre no los duplica. */
function leerCarpeta(m) {
  var codigo = m['Código'], id = /[\w\-]{25,}/.exec(m['Carpeta de Drive']);
  if (!id) throw new Error('el link de la carpeta no es válido');
  var carpeta = DriveApp.getFolderById(id[0]), items = {}, conCarpeta = {}, silabos = [];

  recorrer(carpeta.getFiles(), function (f) {
    if (/^s[ií]labo/i.test(f.getName().normalize('NFC')) && f.getMimeType() === 'application/vnd.google-apps.spreadsheet') return silabos.push(f);
    items['suelto|' + codigo + '|' + f.getId()] = { tipo: 'suelto', clase: '', datos: { Nombre: f.getName(), Link: f.getUrl() } };
  });
  recorrer(carpeta.getFolders(), function (s) {
    var n = /^clase\s*0*(\d+)/i.exec(s.getName());
    if (!n) return;
    conCarpeta[n[1]] = true;
    recorrer(s.getFiles(), function (f) {
      // Un acceso directo lleva al archivo original
      var esAtajo = f.getMimeType() === 'application/vnd.google-apps.shortcut';
      var mime = esAtajo ? f.getTargetMimeType() : f.getMimeType(), original = esAtajo ? f.getTargetId() : f.getId();
      items['archivo|' + codigo + '|' + n[1] + '|' + original] = {
        tipo: 'material', clase: n[1],
        datos: { Tipo: tipoDe(mime), Nombre: f.getName().replace(/\.(pdf|pptx?|docx?|mp4|mov)$/i, ''), Link: 'https://drive.google.com/open?id=' + original }
      };
    });
  });

  if (silabos.length !== 1) throw new Error(silabos.length ? 'hay más de un archivo que empieza con "Sílabo"' : 'falta el archivo "Sílabo"');
  var libro = SpreadsheetApp.openById(silabos[0].getId()), general = {};
  hojaDe(libro, 'Materia').getDataRange().getDisplayValues().forEach(function (f) { general[f[0].trim()] = (f[1] || '').trim(); });
  items['materia|' + codigo] = { tipo: 'materia', clase: '', datos: elegir(general, CAMPOS_MATERIA) };
  leerSilabo(libro, 'Clases').forEach(function (c) {
    if (!/^\d{1,3}$/.test(c.Clase)) return;
    var n = String(parseInt(c.Clase, 10)), datos = elegir(c, CAMPOS_CLASE);
    if (!CAMPOS_CLASE.some(function (t) { return datos[t]; })) return; // fila todavía vacía
    if (items['clase|' + codigo + '|' + n]) throw new Error('la clase ' + n + ' está repetida en el sílabo');
    items['clase|' + codigo + '|' + n] = { tipo: 'clase', clase: n, datos: datos };
    if (!conCarpeta[n]) { carpeta.createFolder('Clase ' + n); conCarpeta[n] = true; }
  });
  leerSilabo(libro, 'Links').forEach(function (l) {
    if (l.Clase && l.Nombre && /^https?:\/\//i.test(l.Link)) {
      items['link|' + codigo + '|' + l.Clase + '|' + l.Link] = { tipo: 'material', clase: l.Clase, datos: { Tipo: l.Tipo.toUpperCase() || 'LINK', Nombre: l.Nombre, Link: l.Link } };
    }
  });
  leerSilabo(libro, 'Entregas').forEach(function (e) {
    if (e.Clase && e.Entrega) items['entrega|' + codigo + '|' + e.Clase + '|' + e.Entrega] = { tipo: 'entrega', clase: e.Clase, datos: elegir(e, ['Entrega', 'Fecha límite', 'Link']) };
  });
  return items;
}

function leerSilabo(libro, nombre) {
  var h = hojaDe(libro, nombre), titulos = h.getDataRange().getDisplayValues()[0].map(function (t) { return t.trim(); });
  PESTANAS_SILABO[nombre].forEach(function (t) {
    if (titulos.indexOf(t) < 0) throw new Error('en el sílabo, pestaña ' + nombre + ', falta la columna "' + t + '"');
  });
  return filas(h);
}

function tipoDe(mime) {
  if (/^video\//.test(mime)) return 'VIDEO';
  if (/pdf/.test(mime)) return 'PDF';
  if (/presentation|powerpoint/.test(mime)) return 'PPT';
  if (/document|msword/.test(mime)) return 'DOC';
  return 'LINK';
}

// ---------- Comparación ----------
function comparar(codigo, items, registro) {
  var r = [], proponer = function (clave, item, cambio, detalle, cambios) {
    r.push({ clave: clave, codigo: codigo, clase: item.clase, cambio: cambio, detalle: detalle, link: (item.datos && item.datos.Link) || '', datos: { tipo: item.tipo, clase: item.clase, todo: item.datos, cambios: cambios } });
  };
  Object.keys(items).forEach(function (clave) {
    var it = items[clave], reg = registro[clave] || {}, base = reg.a || enLaHoja(codigo, it);
    if (base && mismo(base, it.datos)) return;
    if (reg.r && mismo(reg.r, it.datos)) return; // ya se rechazó así como está
    if (it.tipo === 'suelto') return proponer(clave, it, 'Archivo fuera de lugar', '"' + it.datos.Nombre + '" no está en la carpeta de una clase. El docente tiene que moverlo; aquí no hay nada que aprobar.', {});
    var cambios = {}, lineas = [];
    Object.keys(it.datos).forEach(function (t) {
      var antes = base ? base[t] || '' : '', ahora = it.datos[t];
      if (base && antes === ahora) return;
      cambios[t] = ahora;
      if (ahora || antes) lineas.push(t + ': ' + (antes ? antes + ' → ' : '') + (ahora || '(vacío)'));
    });
    if (!lineas.length) return;
    var que = { materia: 'sílabo de la materia', clase: 'clase', material: 'material', entrega: 'entrega' }[it.tipo];
    proponer(clave, it, base ? 'Cambia: ' + que : 'Agrega: ' + que, lineas.join('\n'), cambios);
  });
  // Lo aceptado antes que ya no está en la carpeta
  Object.keys(registro).forEach(function (clave) {
    var p = clave.split('|'), a = registro[clave].a;
    if (p[1] !== codigo || !a || items[clave] || p[0] === 'suelto' || registro[clave].r === 'quitar') return;
    var tipo = { archivo: 'material', link: 'material' }[p[0]] || p[0];
    proponer(clave, { tipo: tipo, clase: p[2] || '', datos: null }, 'Quita: ' + tipo, a.Nombre || a.Entrega || a.Tema || '', null);
  });
  return r;
}

// Lo que ya cargó un administrador a mano. null si no está.
function enLaHoja(codigo, it) {
  if (it.tipo === 'suelto') return null;
  var f = buscarFila(codigo, it.tipo, it.clase, it.datos);
  return f ? (it.tipo === 'material' ? it.datos : elegir(f, Object.keys(it.datos))) : null;
}

var DESTINO = { materia: 'Materias', clase: 'Clases', material: 'Materiales', entrega: 'Entregas' };
function buscarFila(codigo, tipo, clase, datos) {
  return filas(pestana(DESTINO[tipo])).filter(function (f) {
    if (!igual(f['Código'], codigo)) return false;
    if (tipo === 'materia') return true;
    if (!igual(f.Clase, clase)) return false;
    if (tipo === 'material') return mismoLink(f.Link, datos.Link);
    return tipo === 'clase' || igual(f.Entrega, datos.Entrega);
  })[0];
}

function anotarPropuestas(propuestas, leidas) {
  var h = pestana(REVISION), porClave = {};
  propuestas.forEach(function (p) { porClave[p.clave] = p; });
  // De abajo hacia arriba, porque se borran filas
  filas(h).reverse().forEach(function (f) {
    if (f['Decisión'] !== 'Pendiente' || !leidas[f.Materia]) return;
    var p = porClave[f.Clave];
    if (!p) return h.deleteRow(f._fila); // el docente lo deshizo antes de la revisión
    if (f.Datos !== JSON.stringify(p.datos)) escribir(h, f._fila, comoFila(p));
    delete porClave[f.Clave];
  });
  Object.keys(porClave).forEach(function (k) { agregar(h, comoFila(porClave[k])); });
}

function comoFila(p) {
  return {
    'Decisión': 'Pendiente', Detectado: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm'),
    Materia: p.codigo, Clase: p.clase, Cambio: p.cambio, Detalle: p.detalle, Link: p.link, Clave: p.clave, Datos: JSON.stringify(p.datos)
  };
}

// ---------- Decisiones ----------
function aplicarDecisiones() {
  var h = pestana(REVISION), registro = null;
  filas(h).forEach(function (f) {
    var aprobar = f['Decisión'] === 'Aprobar';
    if (!aprobar && f['Decisión'] !== 'Rechazar') return;
    registro = registro || leerRegistro();
    var d = JSON.parse(f.Datos), reg = registro[f.Clave] = registro[f.Clave] || {}, aviso = '';
    if (!aprobar) reg.r = d.todo || 'quitar';
    else if (d.todo) {
      if (d.tipo !== 'suelto') aviso = aplicar(f.Materia, d, reg.a);
      reg.a = d.todo; delete reg.r;
    } else {
      var vieja = buscarFila(f.Materia, d.tipo, d.clase, reg.a);
      if (vieja) pestana(DESTINO[d.tipo]).deleteRow(vieja._fila);
      delete registro[f.Clave];
    }
    guardarRegistro(registro); // antes de marcar la fila: si algo falla en la siguiente, esta no se repite
    escribir(h, f._fila, { 'Decisión': aprobar ? 'Aprobado' : 'Rechazado', Detalle: f.Detalle + aviso });
  });
}

// Pasa un cambio aprobado a su pestaña. Solo toca lo que cambió, para respetar lo que se corrigió a mano.
function aplicar(codigo, d, antes) {
  var h = pestana(DESTINO[d.tipo]), fila = buscarFila(codigo, d.tipo, d.clase, antes || d.todo);
  // Un material cargado a mano con el mismo nombre y el link pendiente se completa en vez de duplicarse
  if (!fila && d.tipo === 'material') fila = filas(h).filter(function (f) { return igual(f['Código'], codigo) && igual(f.Clase, d.clase) && !f.Link && igual(f.Nombre, d.todo.Nombre); })[0];
  if (fila) escribir(h, fila._fila, d.cambios);
  else agregar(h, Object.assign({ 'Código': codigo, Clase: d.clase }, d.todo));
  if (d.tipo !== 'material') return '';
  var id = /^https:\/\/drive\.google\.com\/open\?id=([\w\-]+)$/.exec(d.todo.Link);
  if (!id) return '';
  // Sin esto el estudiante recibe el link pero Drive no lo deja abrirlo
  try {
    DriveApp.getFileById(id[1]).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return '';
  } catch (e) {
    return '\nFalta compartir el archivo: ábrelo y elige "Cualquier persona con el enlace".';
  }
}

// ---------- Registro ----------
function leerRegistro() {
  var r = {};
  filas(pestana(REGISTRO)).forEach(function (f) {
    if (!f.Clave) return;
    r[f.Clave] = {};
    if (f.Aceptado) r[f.Clave].a = JSON.parse(f.Aceptado);
    if (f.Rechazado) r[f.Clave].r = JSON.parse(f.Rechazado);
  });
  return r;
}
function guardarRegistro(registro) {
  var h = pestana(REGISTRO), datos = Object.keys(registro).map(function (k) {
    var x = registro[k];
    return [k, x.a ? JSON.stringify(x.a) : '', x.r ? JSON.stringify(x.r) : ''];
  });
  var habia = h.getLastRow() - 1, faltan = datos.length + 1 - h.getMaxRows();
  if (faltan > 0) h.insertRowsAfter(h.getMaxRows(), faltan);
  if (datos.length) h.getRange(2, 1, datos.length, 3).setNumberFormat('@').setValues(datos);
  if (habia > datos.length) h.getRange(datos.length + 2, 1, habia - datos.length, 3).clearContent();
}

// ---------- Preparación de la hoja ----------
function prepararRevision(libro) {
  if (!libro.getSheetByName(REVISION)) {
    var h = libro.insertSheet(REVISION, 1);
    tabla(h, [COL_REVISION], [110, 130, 80, 60, 170, 520, 260, 80, 80]);
    h.getRange(2, 1, h.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(DECISIONES, true).build());
    h.getRange(1, 8, h.getMaxRows(), 2).setWrap(false);
    h.hideColumns(8, 2);
  }
  if (!libro.getSheetByName(REGISTRO)) {
    var g = libro.insertSheet(REGISTRO, libro.getSheets().length);
    tabla(g, [['Clave', 'Aceptado', 'Rechazado']], [300, 300, 300]);
    g.hideSheet();
  }
}

function prepararInstrucciones(libro) {
  var h = libro.getSheetByName('Instrucciones');
  if (!h || h.getDataRange().getDisplayValues().some(function (f) { return f[0] === 'Carpetas y sílabo'; })) return;
  var nuevas = [
    ['Carpetas y sílabo', ''],
    ['Carpeta de cada materia', 'Se crea sola al agregar la materia con código, nombre y docente. El link queda en la pestaña Materias. Compártela con su docente como Editor.'],
    ['Qué hace el docente', 'Completa el archivo Sílabo de su carpeta y sube los archivos a la carpeta de cada clase. No necesita entrar a esta hoja.'],
    ['Revisar los cambios', 'Pestaña Revisión: en la columna Decisión elige Aprobar o Rechazar. Lo aprobado pasa solo a las demás pestañas, y el archivo queda visible para quien tenga el enlace.'],
    ['Publicar', 'Después de aprobar, entra en la web a Administrar > Publicar los cambios de la hoja.']
  ];
  var inicio = h.getLastRow() + 2;
  h.getRange(inicio, 1, nuevas.length, 2).setValues(nuevas).setWrap(true).setVerticalAlignment('top');
  h.getRange(inicio, 1).setFontWeight('bold').setFontColor('#1D3623');
}

function tabla(h, valores, anchos) {
  if (h.getMaxColumns() < anchos.length) h.insertColumnsAfter(h.getMaxColumns(), anchos.length - h.getMaxColumns());
  // Todo como texto, para que Google no cambie las fechas ni las horas
  h.getRange(1, 1, h.getMaxRows(), anchos.length).setNumberFormat('@').setWrap(true).setVerticalAlignment('top');
  h.getRange(1, 1, valores.length, valores[0].length).setValues(valores.map(function (f) { return f.map(seguro); }));
  h.getRange(1, 1, 1, anchos.length).setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#1D3623');
  h.setFrozenRows(1);
  anchos.forEach(function (a, i) { h.setColumnWidth(i + 1, a); });
}

function agregarColumnas(h, titulos) {
  var hay = titulosDe(h);
  titulos.filter(function (t) { return hay.indexOf(t) < 0; }).forEach(function (t) {
    var c = h.getLastColumn() + 1;
    if (c > h.getMaxColumns()) h.insertColumnAfter(h.getMaxColumns());
    h.getRange(1, c, h.getMaxRows(), 1).setNumberFormat('@').setWrap(true).setVerticalAlignment('top');
    h.getRange(1, c).setValue(t).setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#1D3623');
    h.setColumnWidth(c, 260);
  });
}

// ---------- Utilidades ----------
function conCandado(f) {
  var c = LockService.getScriptLock();
  c.waitLock(60000);
  try { f(); SpreadsheetApp.flush(); } finally { c.releaseLock(); }
}
function pestana(nombre) { return hojaDe(SpreadsheetApp.getActive(), nombre); }
function hojaDe(libro, nombre) {
  var h = libro.getSheetByName(nombre);
  if (!h) throw new Error('falta la pestaña ' + nombre + ' en "' + libro.getName() + '"');
  return h;
}
function titulosDe(h) { return h.getRange(1, 1, 1, h.getLastColumn()).getDisplayValues()[0].map(function (t) { return t.trim(); }); }
// Cada fila con algo escrito, por título. _fila es su número en la pestaña.
function filas(h) {
  var v = h.getDataRange().getDisplayValues(), titulos = v[0].map(function (t) { return t.trim(); });
  return v.slice(1).map(function (f, i) {
    var o = { _fila: i + 2 };
    titulos.forEach(function (t, c) { if (t) o[t] = f[c].trim(); });
    return o;
  }).filter(function (o) { return titulos.some(function (t) { return t && o[t]; }); });
}
function escribir(h, fila, datos) {
  var titulos = titulosDe(h);
  Object.keys(datos).forEach(function (t) {
    var c = titulos.indexOf(t);
    if (c >= 0) h.getRange(fila, c + 1).setNumberFormat('@').setValue(seguro(datos[t]));
  });
}
function agregar(h, datos) {
  // La primera fila libre después de la última con datos (las listas desplegables no cuentan)
  var usadas = filas(h), fila = usadas.length ? usadas[usadas.length - 1]._fila + 1 : 2;
  if (fila > h.getMaxRows()) h.insertRowAfter(h.getMaxRows());
  escribir(h, fila, datos);
}
// Un texto del docente que empieza con = no se ejecuta como fórmula
function seguro(s) { s = String(s == null ? '' : s); return /^[=+]/.test(s) ? "'" + s : s; }
function elegir(o, campos) { var r = {}; campos.forEach(function (c) { r[c] = o[c] || ''; }); return r; }
function mismo(a, b) { return Object.keys(b).every(function (k) { return (a[k] || '') === (b[k] || ''); }); }
function igual(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
function mismoLink(a, b) {
  var id = function (s) { var m = /(?:drive|docs)\.google\.com\/.*?(?:\/d\/|[?&]id=)([\w\-]{20,})/.exec(s || ''); return m ? m[1] : String(s || '').trim(); };
  return id(a) !== '' && id(a) === id(b);
}
function recorrer(it, f) { while (it.hasNext()) f(it.next()); }
