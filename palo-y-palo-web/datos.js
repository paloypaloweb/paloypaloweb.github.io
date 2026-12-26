/* Palo & Palo: prepara el contenido para cada página.
   Los docentes editan la hoja de Google; un administrador la publica desde panel.html y queda en Firestore.
   La hoja es privada: solo hace falta compartirla con quienes la editan. */
(function () {
  var HOJA = '1bGS-s9d_1gOa6Hy2lIRQ29eG_VitSp2Oay_TeBcx93w';
  var DURACION_MIN = 60; // si la materia no indica cuánto dura la clase
  var DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  var DIAS_LARGOS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var COLOR = { VIDEO: ['#1D3623', '#F2E9D8'], PDF: ['#EAD5BE', '#111'], PPT: ['#D9E2C8', '#111'], DOC: ['#D9E2C8', '#111'], LINK: ['#E3D6B8', '#111'] };

  // Columnas que la web necesita en cada pestaña (sin tildes ni mayúsculas).
  // Son opcionales: "duracion (min)" en Materias, "contenidos" en Clases,
  // "formacion" y "experiencia" en Docentes.
  var PESTANAS = {
    Materias: ['codigo', 'materia', 'descripcion', 'docente', 'dias y hora', 'total de clases', 'link en vivo'],
    Clases: ['codigo', 'clase', 'fecha', 'hora', 'tema', 'link en vivo'],
    Materiales: ['codigo', 'clase', 'tipo', 'nombre', 'link'],
    Docentes: ['nombre', 'especialidad', 'presentacion', 'horario de consultas', 'whatsapp', 'link de la foto'],
    Entregas: ['codigo', 'clase', 'entrega', 'fecha limite', 'link'],
    Feriados: ['fecha', 'motivo']
  };

  function simple(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' '); }

  // ---------- Lectura de la hoja (solo desde panel.html, con el permiso del administrador) ----------
  function leerHoja(token) {
    var nombres = Object.keys(PESTANAS);
    var url = 'https://sheets.googleapis.com/v4/spreadsheets/' + HOJA + '/values:batchGet?' +
      nombres.map(function (n) { return 'ranges=' + encodeURIComponent(n); }).join('&');
    return fetch(url, { headers: { Authorization: 'Bearer ' + token } }).then(function (r) {
      return r.json().then(function (j) {
        if (r.ok) return j;
        var m = (j.error && j.error.message) || '';
        if (/has not been used|is disabled/i.test(m)) throw new Error('Falta activar Google Sheets API en el proyecto de Firebase.');
        if (r.status === 403 || r.status === 404) throw new Error('Tu cuenta de Google no tiene permiso para ver la hoja de contenido.');
        if (/Unable to parse range/i.test(m)) throw new Error('Falta una pestaña en la hoja o cambió de nombre. Tienen que estar: ' + nombres.join(', ') + '.');
        throw new Error('Google no pudo leer la hoja. Vuelve a intentarlo en unos minutos.');
      });
    }).then(function (j) {
      var h = {};
      nombres.forEach(function (n, i) { h[n] = filas(n, j.valueRanges[i].values || []); });
      return h;
    });
  }

  function filas(nombre, valores) {
    var titulos = (valores[0] || []).map(simple);
    PESTANAS[nombre].forEach(function (t) {
      if (titulos.indexOf(t) < 0) throw new Error('En la pestaña ' + nombre + ' falta la columna "' + t + '".');
    });
    return valores.slice(1).map(function (f) {
      var o = {};
      titulos.forEach(function (t, i) { if (t) o[t] = f[i] == null ? '' : String(f[i]).trim(); });
      return o;
    }).filter(function (o) { return PESTANAS[nombre].some(function (t) { return o[t]; }); });
  }

  // Separa la hoja por curso: así cada estudiante recibe solo los suyos
  function separar(h) {
    var porCurso = {}, catalogo = [], claves = {};
    h.Materias.forEach(function (m) {
      if (!m.codigo) return;
      if (!/^[\w\-]{1,40}$/.test(m.codigo)) throw new Error('El código "' + m.codigo + '" solo puede tener letras sin tilde, números y guiones.');
      if (claves[simple(m.codigo)]) throw new Error('El código "' + m.codigo + '" está repetido en la pestaña Materias.');
      claves[simple(m.codigo)] = m.codigo;
      porCurso[m.codigo] = { orden: catalogo.length, materia: m, clases: [], materiales: [], entregas: [] };
      catalogo.push({ codigo: m.codigo, nombre: m.materia || m.codigo });
    });
    if (!catalogo.length) throw new Error('La pestaña Materias está vacía. No se cambió nada en la web.');
    [['Clases', 'clases'], ['Materiales', 'materiales'], ['Entregas', 'entregas']].forEach(function (p) {
      h[p[0]].forEach(function (f) { var c = claves[simple(f.codigo)]; if (c) porCurso[c][p[1]].push(f); });
    });
    return { porCurso: porCurso, catalogo: catalogo };
  }

  // ---------- Valores ----------
  function fecha(s, hora) {
    var m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/.exec(s || '');
    if (!m) return null;
    var h = /^(\d{1,2})[:.](\d{2})/.exec(hora || '');
    var a = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    var d = new Date(a, m[2] - 1, +m[1], h ? +h[1] : 0, h ? +h[2] : 0);
    return d.getMonth() === m[2] - 1 && d.getDate() === +m[1] ? d : null;
  }
  function link(s) {
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.\-]*:/i.test(s) && /^[^\s\/]+\.[^\s]+$/.test(s)) s = 'https://' + s;
    return /^https?:\/\//i.test(s) ? s : '';
  }
  function foto(s) {
    if (/^img\/[\w\-\/]+\.(jpe?g|png|webp)$/i.test(s)) return s; // foto guardada en la propia web
    s = link(s);
    var d = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*?id=)([\w\-]+)/.exec(s);
    return d ? 'https://drive.google.com/thumbnail?id=' + d[1] + '&sz=w400' : s;
  }
  function dia(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function mismoDia(a, b) { return +dia(a) === +dia(b); }
  function corta(d) { return d.getDate() + ' ' + MESES[d.getMonth()].slice(0, 3); }
  function conDia(d) { return DIAS[d.getDay()] + ' ' + corta(d); }
  function hhmm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function cuantos(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function donde(url) {
    if (!url) return 'Link pendiente';
    if (/youtu\.?be/.test(url)) return 'YouTube';
    if (/forms\.(google|gle)|docs\.google\.com\/forms/.test(url)) return 'Google Forms';
    if (/(drive|docs)\.google\.com/.test(url)) return 'Google Drive';
    return url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
  }

  // ---------- Armado del contenido ----------
  function armar(h, ahora) {
    var porCodigo = {};
    var materias = h.Materias.filter(function (m) { return m.codigo; }).map(function (m) {
      var o = {
        codigo: m.codigo, sigla: m.codigo, nombre: m.materia || m.codigo, descripcion: m.descripcion, docente: m.docente,
        dias: m['dias y hora'] || 'Horario por confirmar', duracion: parseInt(m['duracion (min)'], 10) || DURACION_MIN, total: parseInt(m['total de clases'], 10) || 0, vivo: link(m['link en vivo']),
        href: 'materia.html?m=' + encodeURIComponent(m.codigo), clases: [], entregas: []
      };
      porCodigo[simple(m.codigo)] = o;
      return o;
    });

    h.Clases.forEach(function (c) {
      var m = porCodigo[simple(c.codigo)];
      if (!m || !c.clase) return;
      var d = fecha(c.fecha, c.hora), conHora = /^\d{1,2}[:.]\d{2}/.test(c.hora);
      m.clases.push({
        n: c.clase, tema: c.tema || 'Tema por confirmar', contenidos: c.contenidos || '', cuando: d, hora: d && conHora ? hhmm(d) : '',
        fin: d ? (conHora ? new Date(+d + m.duracion * 60000) : new Date(+dia(d) + 864e5)) : null,
        vivo: link(c['link en vivo']) || m.vivo, vivoPropio: link(c['link en vivo']), hoja: c.hoja || null, materia: m, materiales: []
      });
    });

    var nuevos = [];
    h.Materiales.forEach(function (x) {
      var m = porCodigo[simple(x.codigo)];
      if (!m) return;
      var k = m.clases.filter(function (c) { return simple(c.n) === simple(x.clase); })[0];
      if (!k) return;
      var tipo = x.tipo.toUpperCase() || 'LINK', col = COLOR[tipo] || COLOR.LINK, url = link(x.link);
      var mat = { id: k.n + ' | ' + (x.nombre || url), tipo: tipo, nombre: x.nombre || 'Material', donde: donde(url), url: url, conLink: !!url, sinLink: !url, propio: x.propio || null, bg: col[0], fg: col[1] };
      k.materiales.push(mat);
      if (url) nuevos.push({ tipo: tipo, nombre: mat.nombre, donde: m.nombre + ' · Clase ' + k.n, href: m.href + '&c=' + encodeURIComponent(k.n) + '#materiales' });
    });

    var todas = [];
    materias.forEach(function (m) {
      m.clases.sort(function (a, b) { return a.cuando && b.cuando ? a.cuando - b.cuando : (parseFloat(a.n) || 0) - (parseFloat(b.n) || 0); });
      var dadas = 0, mats = 0, prox = null;
      m.clases.forEach(function (c) {
        c.pasada = !!(c.fin && c.fin <= ahora);
        c.grabada = c.materiales.some(function (x) { return x.tipo === 'VIDEO' && x.conLink; });
        if (c.pasada) dadas++; else if (!prox && c.cuando) prox = c;
        c.listos = c.materiales.filter(function (x) { return x.conLink; }).length;
        mats += c.listos;
        todas.push(c);
      });
      m.proxima = prox;
      if (prox) prox.proxima = true;
      m.total = Math.max(m.total, m.clases.length);
      m.dadas = dadas;
      m.pct = m.total ? Math.round(dadas / m.total * 100) + '%' : '0%';
      m.avance = dadas + ' de ' + cuantos(m.total, 'clase', 'clases');
      m.disponibles = mats;
      m.materiales = cuantos(mats, 'material', 'materiales');
    });

    var entregas = h.Entregas.map(function (e) {
      var m = porCodigo[simple(e.codigo)], d = fecha(e['fecha limite']);
      if (m) m.entregas.push({ id: (e.clase || '') + ' | ' + (e.entrega || 'Entrega'), nombre: e.entrega || 'Entrega', clase: e.clase, cuando: d, propio: e.propio || null });
      if (!m || !d || dia(d) < dia(ahora)) return null;
      var url = link(e.link);
      return { cuando: d, nombre: e.entrega || 'Entrega', materia: m.nombre + (e.clase ? ' · Clase ' + e.clase : ''), clase: e.clase, corto: m.nombre, fecha: conDia(d), url: url, conLink: !!url };
    }).filter(Boolean).sort(function (a, b) { return a.cuando - b.cuando; });

    var feriados = h.Feriados.map(function (f) { return { cuando: fecha(f.fecha), motivo: f.motivo || 'Feriado' }; }).filter(function (f) { return f.cuando; });

    var proximas = todas.filter(function (c) { return c.cuando && !c.pasada; }).sort(function (a, b) { return a.cuando - b.cuando; });

    // Lo que pasa desde hoy y durante los 6 días siguientes
    var hoy = dia(ahora), limite = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 7), semana = [];
    var entra = function (d) { return d >= hoy && d < limite; };
    var item = function (d, titulo, detalle, estado, bg) { semana.push({ cuando: d, dia: DIAS[d.getDay()], num: d.getDate(), titulo: titulo, detalle: detalle, estado: estado, bg: bg }); };
    proximas.forEach(function (c) { if (entra(c.cuando)) item(c.cuando, c.materia.nombre + ' · Clase ' + c.n, c.hora ? 'En vivo a las ' + c.hora : 'Hora por confirmar', 'En vivo', '#809D71'); });
    entregas.forEach(function (e) { if (entra(e.cuando)) item(e.cuando, e.corto + ' · ' + e.nombre, e.clase ? 'Entrega de la clase ' + e.clase : 'Fecha límite', 'Entrega', '#E3D6B8'); });
    feriados.forEach(function (f) { if (entra(f.cuando)) item(f.cuando, 'Sin clases', f.motivo, 'Libre', '#E8DFCC'); });
    semana.sort(function (a, b) { return a.cuando - b.cuando; });

    var docentes = h.Docentes.filter(function (d) { return d.nombre; }).map(function (d) {
      var suyas = materias.filter(function (m) { return simple(m.docente) === simple(d.nombre); });
      var tel = d.whatsapp.replace(/\D/g, ''), img = foto(d['link de la foto']);
      return {
        nombre: d.nombre, especialidad: d.especialidad, presentacion: d.presentacion, conPresentacion: !!d.presentacion,
        formacion: d.formacion, conFormacion: !!d.formacion, experiencia: d.experiencia, conExperiencia: !!d.experiencia, consultas: d['horario de consultas'] || 'Por confirmar',
        materias: suyas, dias: suyas.map(function (m) { return m.dias; }).join(' / ') || 'Horario por confirmar',
        href: suyas.length ? suyas[0].href : 'index.html', whatsapp: tel ? 'https://wa.me/' + tel : '', conWhatsapp: !!tel,
        foto: img, conFoto: !!img, sinFoto: !img
      };
    });

    return { materias: materias, porCodigo: porCodigo, proxima: proximas[0] || null, semana: semana, nuevos: nuevos.slice(-4).reverse(), entregas: entregas, feriados: feriados, docentes: docentes };
  }

  /* Progreso de un estudiante en una materia. Una clase cuenta como completada si el docente
     le puso presente o si el estudiante la marcó como vista. */
  function progreso(m, avance, seguimiento) {
    var a = avance || {}, s = seguimiento || {}, asis = s.asistencia || {}, ent = s.entregas || {};
    var esta = function (l, x) { return (l || []).indexOf(x) >= 0; };
    var r = { completas: 0, presentes: 0, ausentes: 0, abiertos: 0, entregadas: 0, comentario: s.comentario || '' };
    r.clases = m.clases.map(function (c) {
      var o = { n: c.n, tema: c.tema, presente: asis[c.n] === true, ausente: asis[c.n] === false, vista: esta(a.vistas, c.n), entroVivo: esta(a.vivo, c.n) };
      o.completa = o.presente || o.vista;
      if (o.completa) r.completas++;
      if (o.presente) r.presentes++;
      if (o.ausente) r.ausentes++;
      c.materiales.forEach(function (x) { if (x.conLink && esta(a.abiertos, x.id)) r.abiertos++; });
      return o;
    });
    r.entregas = m.entregas.map(function (e) {
      var hecha = typeof ent[e.id] === 'string';
      if (hecha) r.entregadas++;
      return { id: e.id, nombre: e.nombre, clase: e.clase, entregada: hecha, nota: ent[e.id] || '' };
    });
    r.pct = m.total ? Math.round(r.completas / m.total * 100) + '%' : '0%';
    r.texto = r.completas + ' de ' + cuantos(m.total, 'clase', 'clases');
    r.ultima = a.actualizado ? a.actualizado.toDate() : null;
    return r;
  }

  // ---------- Lo que usan las páginas ----------
  var P = window.PYP = {
    hoja: 'https://docs.google.com/spreadsheets/d/' + HOJA + '/edit',
    MESES: MESES, corta: corta, conDia: conDia, mismoDia: mismoDia, cuantos: cuantos,
    progreso: progreso, armar: armar, link: link, fecha: fecha, TIPOS: Object.keys(COLOR),
    ahora: function () { return new Date(); },
    hoyLargo: function () { var d = P.ahora(); return DIAS_LARGOS[d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()]; },
    // "Hoy · 18:00", "Mañana · 18:00" o "Mar 22 dic · 18:00"
    cuando: function (c) {
      var a = P.ahora(), man = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1);
      return (mismoDia(c.cuando, a) ? 'Hoy' : mismoDia(c.cuando, man) ? 'Mañana' : conDia(c.cuando)) + (c.hora ? ' · ' + c.hora : '');
    },
    // Lee la hoja y la publica. Devuelve cuántos cursos quedaron.
    publicarHoja: function () {
      return PYPAcceso.permisoHoja().then(leerHoja).then(function (h) {
        var p = separar(h);
        return PYPAcceso.publicar(h, p.catalogo, p.porCurso).then(function () { return p.catalogo.length; });
      });
    },
    /* Une una página con el contenido de quien ingresó. Deja en el estado: datos, cargando, error, sesion, progreso. */
    conectar: function (comp) {
      Object.assign(comp.state, { datos: null, cargando: true, error: false, sesion: null, progreso: {} });
      PYPAcceso.exigir().then(function (s) {
        comp.state.sesion = s;
        return Promise.all([PYPAcceso.contenido(s), PYPAcceso.miProgreso(s)]);
      }).then(function (r) {
        var h = r[0];
        comp.state.progreso = r[1];
        comp.setState({ datos: armar(h, P.ahora()), cargando: false });
        if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
      }).catch(function (e) {
        console.error('Palo & Palo:', e.message);
        comp.setState({ cargando: false, error: true });
      });
    },
    // Valores comunes a todas las páginas
    base: function (comp) { var s = comp.state; return { listo: !!s.datos, cargando: s.cargando, error: s.error, admin: !!(s.sesion && s.sesion.admin), docente: !!(s.sesion && (s.sesion.admin || s.sesion.clases.length)), salir: PYPAcceso.salir }; }
  };
})();
