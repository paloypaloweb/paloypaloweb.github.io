/* Palo & Palo: ingreso con Google y permisos de cada estudiante (Firebase).

   Documentos en Firestore:
   - estudiantes/{uid}   datos que completa el estudiante en registro.html
   - accesos/{uid}       cursos habilitados; solo los cambia un administrador
   - admins/{correo}     administradores; se crean a mano en la consola de Firebase
   - docentes/{correo}   cursos que da cada docente; solo los cambia un administrador
   - cursos/{codigo}     clases, links y materiales; solo los lee quien tiene ese curso o lo da
     - aportes/{clase}   clases, materiales y entregas que carga el docente desde docente.html
     - alumnos/{uid}     nombre de cada estudiante habilitado, para el docente
     - avance/{uid}      lo que registra la web: clases vistas, materiales abiertos, ingreso al vivo
     - seguimiento/{uid} lo que anota el docente: asistencia, entregas, notas y comentario
   - general/catalogo    nombres de los cursos, para el registro
   - general/docentes, general/feriados
   Quién puede leer y escribir cada uno lo deciden las reglas de firebase/firestore.rules. */
(function () {
  var cfg = window.PYP_FIREBASE || {};
  var configurado = !!(cfg.apiKey && cfg.projectId && window.firebase);
  var auth, db;
  if (configurado) {
    firebase.initializeApp(cfg);
    auth = firebase.auth();
    db = firebase.firestore();
    auth.languageCode = 'es';
  }

  function datos(ruta) {
    return db.doc(ruta).get().then(function (d) { return d.exists ? d.data() : null; });
  }

  // Mientras las reglas nuevas no estén publicadas en Firebase, la web sigue funcionando como antes
  function sinPermiso(valor) {
    return function (e) { if (e.code === 'permission-denied') return valor; throw e; };
  }
  function porId(q) { var o = {}; q.forEach(function (d) { o[d.id] = d.data(); }); return o; }
  // Único lugar donde se escriben los aportes del docente. datos null borra la clase.
  function escribirAporte(codigo, n, datos) {
    var ref = db.doc('cursos/' + codigo + '/aportes/' + String(n).trim().toLowerCase().replace(/[^\w\-]/g, '-'));
    return datos ? ref.set(Object.assign({ actualizado: ahora() }, datos), { merge: true }) : ref.delete();
  }
  function ahora() { return firebase.firestore.FieldValue.serverTimestamp(); }

  /* Suma a un curso publicado desde la hoja lo que cargó su docente. En una misma clase vale lo que
     escribió el docente; lo que dejó vacío sale de la hoja. */
  function unir(curso, aportes) {
    var clave = function (x) { return String(x || '').trim().toLowerCase(); }, codigo = curso.materia.codigo;
    var r = { orden: curso.orden, materia: curso.materia, clases: curso.clases.map(function (c) { return Object.assign({}, c, { hoja: c }); }), materiales: curso.materiales.slice(), entregas: curso.entregas.slice() };
    Object.keys(aportes).forEach(function (id) {
      var a = aportes[id], n = a.clase.clase;
      var fila = r.clases.filter(function (c) { return clave(c.clase) === clave(n); })[0];
      if (!fila) r.clases.push(fila = { codigo: codigo, clase: n });
      Object.keys(a.clase).forEach(function (k) { if (a.clase[k] && k !== 'clase') fila[k] = a.clase[k]; });
      ['materiales', 'entregas'].forEach(function (l) {
        (a[l] || []).forEach(function (x) { r[l].push(Object.assign({}, x, { codigo: codigo, clase: n, propio: x })); });
      });
    });
    return r;
  }

  // Quién entró y qué tiene habilitado. Sin sesión devuelve null.
  function sesion() {
    if (!configurado) return Promise.reject(new Error('Falta completar firebase-config.js'));
    return new Promise(function (ok, mal) {
      var soltar = auth.onAuthStateChanged(function (u) { soltar(); ok(u); }, mal);
    }).then(function (u) {
      if (!u) return null;
      return Promise.all([datos('admins/' + u.email), datos('estudiantes/' + u.uid), datos('accesos/' + u.uid), datos('docentes/' + u.email).catch(sinPermiso(null))]).then(function (r) {
        return {
          uid: u.uid, correo: u.email, nombreGoogle: u.displayName || '',
          admin: !!r[0], perfil: r[1], cursos: (r[2] && r[2].cursos) || [],
          clases: (r[3] && r[3].cursos) || [] // cursos que da como docente
        };
      });
    });
  }

  function proveedor() {
    var p = new firebase.auth.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return p;
  }

  var MENSAJES = {
    'auth/popup-closed-by-user': '',
    'auth/cancelled-popup-request': '',
    'auth/popup-blocked': 'Tu navegador bloqueó la ventana de Google. Permite las ventanas emergentes y vuelve a intentarlo.',
    'auth/network-request-failed': 'No hay conexión. Revisa tu internet y vuelve a intentarlo.',
    'auth/unauthorized-domain': 'Esta dirección todavía no está autorizada en Firebase.',
    'auth/user-disabled': 'Esta cuenta está deshabilitada. Escríbenos por WhatsApp.'
  };

  var A = window.PYPAcceso = {
    configurado: configurado,
    db: db,
    sesion: sesion,
    ingresar: function () { return auth.signInWithPopup(proveedor()); },
    salir: function () { return auth.signOut().then(function () { location.href = 'ingresar.html'; }); },
    mensaje: function (e) {
      return e && e.code in MENSAJES ? MENSAJES[e.code] : 'No pudimos completar el ingreso. Vuelve a intentarlo en unos minutos.';
    },
    // Google no permite ingresar desde el navegador interno de Instagram o Facebook
    navegadorInterno: function () { return /Instagram|FBAN|FBAV|FB_IAB/i.test(navigator.userAgent); },

    /* Para las páginas con contenido: deja pasar solo a quien tiene algún curso habilitado
       (o es docente o administrador). A los demás los lleva a ingresar.html. */
    exigir: function () {
      if (!configurado) { A.irAIngresar(); return new Promise(function () {}); }
      return sesion().then(function (s) {
        if (s && (s.admin || s.clases.length || (s.perfil && s.cursos.length))) return s;
        A.irAIngresar();
        return new Promise(function () {}); // la página está cambiando
      });
    },
    irAIngresar: function () {
      var aqui = location.pathname.split('/').pop() + location.search + location.hash;
      location.replace('ingresar.html' + (aqui ? '?volver=' + encodeURIComponent(aqui) : ''));
    },
    // Solo se vuelve a páginas de esta misma web
    volver: function () {
      var v = new URLSearchParams(location.search).get('volver') || '';
      return /^(index|materia|perfil|docentes|docente|panel|registro)\.html([?#].*)?$/.test(v) ? v : 'index.html';
    },

    // Contenido que esta persona puede ver, con la misma forma que las pestañas de la hoja
    contenido: function (s) {
      var cursos = s.admin
        ? db.collection('cursos').get().then(function (q) { return q.docs.map(function (d) { return d.data(); }); })
        : Promise.all(s.cursos.concat(s.clases.filter(function (c) { return s.cursos.indexOf(c) < 0; })).map(function (c) { return datos('cursos/' + c); }));
      return Promise.all([cursos, datos('general/docentes'), datos('general/feriados')]).then(function (r) {
        return Promise.all(r[0].filter(Boolean).map(function (c) {
          return db.collection('cursos/' + c.materia.codigo + '/aportes').get().then(porId).catch(sinPermiso({})).then(function (a) { return unir(c, a); });
        })).then(function (cursos) { return [cursos, r[1], r[2]]; });
      }).then(function (r) {
        var h = { Materias: [], Clases: [], Materiales: [], Entregas: [], Docentes: (r[1] && r[1].filas) || [], Feriados: (r[2] && r[2].filas) || [] };
        r[0].sort(function (a, b) { return a.orden - b.orden; }).forEach(function (c) {
          h.Materias.push(c.materia);
          h.Clases = h.Clases.concat(c.clases);
          h.Materiales = h.Materiales.concat(c.materiales);
          h.Entregas = h.Entregas.concat(c.entregas);
        });
        return h;
      });
    },

    catalogo: function () { return datos('general/catalogo').then(function (c) { return (c && c.cursos) || []; }); },

    guardarPerfil: function (s, campos) {
      var ahora = firebase.firestore.FieldValue.serverTimestamp();
      var doc = Object.assign({}, campos, { correo: s.correo, actualizado: ahora, creado: s.perfil ? s.perfil.creado : ahora });
      return db.doc('estudiantes/' + s.uid).set(doc);
    },

    // ---------- Progreso ----------
    // Lo del propio estudiante, por curso: { M1: { avance, seguimiento } }
    miProgreso: function (s) {
      var o = {};
      return Promise.all(s.cursos.map(function (c) {
        return Promise.all(['avance', 'seguimiento'].map(function (x) {
          return datos('cursos/' + c + '/' + x + '/' + s.uid).catch(sinPermiso(null));
        })).then(function (r) { o[c] = { avance: r[0] || {}, seguimiento: r[1] || {} }; });
      })).then(function () { return o; });
    },
    // lista: 'vistas', 'abiertos' o 'vivo'
    anotarAvance: function (s, codigo, lista, valor, quitar) {
      var F = firebase.firestore.FieldValue, d = { actualizado: ahora() };
      d[lista] = quitar ? F.arrayRemove(valor) : F.arrayUnion(valor);
      return db.doc('cursos/' + codigo + '/avance/' + s.uid).set(d, { merge: true });
    },

    // ---------- Docentes ----------
    grupo: function (codigo) {
      return Promise.all(['alumnos', 'avance', 'seguimiento'].map(function (x) {
        return db.collection('cursos/' + codigo + '/' + x).get().then(porId);
      })).then(function (r) {
        return Object.keys(r[0]).map(function (uid) {
          return { uid: uid, nombre: r[0][uid].nombre, avance: r[1][uid] || {}, seguimiento: r[2][uid] || {} };
        }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
      });
    },
    // clase: campos con los títulos de la hoja. El número de clase identifica el documento.
    guardarClase: function (codigo, clase) {
      return escribirAporte(codigo, clase.clase, { clase: clase });
    },
    // lista: 'materiales' o 'entregas'
    cambiarAporte: function (codigo, n, lista, item, quitar) {
      var F = firebase.firestore.FieldValue, d = { clase: { clase: n } };
      d[lista] = quitar ? F.arrayRemove(item) : F.arrayUnion(item);
      return escribirAporte(codigo, n, d);
    },
    quitarClase: function (codigo, n) { return escribirAporte(codigo, n, null); },
    // cambios: { asistencia: { '1': true } }, { entregas: { id: 'nota' } } o { comentario: '…' }. null borra el dato.
    anotarSeguimiento: function (codigo, uid, cambios) {
      var d = { actualizado: ahora() };
      Object.keys(cambios).forEach(function (k) {
        var v = cambios[k];
        if (v && typeof v === 'object') {
          d[k] = {};
          Object.keys(v).forEach(function (i) { d[k][i] = v[i] === null ? firebase.firestore.FieldValue.delete() : v[i]; });
        } else d[k] = v;
      });
      return db.doc('cursos/' + codigo + '/seguimiento/' + uid).set(d, { merge: true });
    },

    // ---------- Administración (las reglas rechazan estas acciones a los demás) ----------
    estudiantes: function () {
      return Promise.all([db.collection('estudiantes').get(), db.collection('accesos').get()]).then(function (r) {
        var accesos = {};
        r[1].forEach(function (d) { accesos[d.id] = d.data(); });
        return r[0].docs.map(function (d) { return Object.assign({ uid: d.id, acceso: accesos[d.id] || null }, d.data()); });
      });
    },
    // "resueltos" guarda los cursos ya decididos, para que un pedido atendido no vuelva a figurar como pendiente
    cambiarAcceso: function (admin, uid, codigo, habilitar) {
      var F = firebase.firestore.FieldValue;
      return db.doc('accesos/' + uid).set({
        cursos: habilitar ? F.arrayUnion(codigo) : F.arrayRemove(codigo),
        resueltos: F.arrayUnion(codigo), actualizado: F.serverTimestamp(), por: admin.correo
      }, { merge: true });
    },
    // null si todavía no se publicaron las reglas nuevas
    docentes: function () {
      return db.collection('docentes').get().then(function (q) {
        return q.docs.map(function (d) { return { correo: d.id, cursos: d.data().cursos || [] }; });
      }).catch(sinPermiso(null));
    },
    guardarDocente: function (correo, cursos) { return db.doc('docentes/' + correo).set({ cursos: cursos, actualizado: ahora() }); },
    quitarDocente: function (correo) { return db.doc('docentes/' + correo).delete(); },
    // Deja en cada curso la lista de nombres que ve el docente, igual a los accesos habilitados
    actualizarListas: function (estudiantes, codigos) {
      return Promise.all(codigos.map(function (c) {
        return db.collection('cursos/' + c + '/alumnos').get().then(function (q) {
          var hay = porId(q), lote = db.batch(), cambios = 0;
          estudiantes.forEach(function (e) {
            if (!e.acceso || (e.acceso.cursos || []).indexOf(c) < 0) return;
            var nombre = e.nombre + ' ' + e.apellido;
            if (!hay[e.uid] || hay[e.uid].nombre !== nombre) { lote.set(db.doc('cursos/' + c + '/alumnos/' + e.uid), { nombre: nombre }); cambios++; }
            delete hay[e.uid];
          });
          Object.keys(hay).forEach(function (uid) { lote.delete(db.doc('cursos/' + c + '/alumnos/' + uid)); cambios++; });
          return cambios ? lote.commit() : null;
        });
      })).catch(sinPermiso(null));
    },
    // Permiso de solo lectura para la hoja, con la misma cuenta que ya ingresó
    permisoHoja: function () {
      var p = new firebase.auth.GoogleAuthProvider();
      p.addScope('https://www.googleapis.com/auth/spreadsheets.readonly');
      p.setCustomParameters({ login_hint: auth.currentUser.email });
      return auth.currentUser.reauthenticateWithPopup(p).then(function (r) { return r.credential.accessToken; });
    },
    // Reemplaza todo el contenido publicado por el de la hoja, en una sola operación
    publicar: function (h, catalogo, porCurso) {
      return db.collection('cursos').get().then(function (q) {
        var lote = db.batch(), ahora = firebase.firestore.FieldValue.serverTimestamp();
        q.forEach(function (d) { if (!porCurso[d.id]) lote.delete(d.ref); });
        Object.keys(porCurso).forEach(function (c) { lote.set(db.doc('cursos/' + c), porCurso[c]); });
        lote.set(db.doc('general/catalogo'), { cursos: catalogo, actualizado: ahora });
        lote.set(db.doc('general/docentes'), { filas: h.Docentes });
        lote.set(db.doc('general/feriados'), { filas: h.Feriados });
        return lote.commit();
      });
    },
    ultimaPublicacion: function () { return datos('general/catalogo').then(function (c) { return c && c.actualizado ? c.actualizado.toDate() : null; }); }
  };
})();
