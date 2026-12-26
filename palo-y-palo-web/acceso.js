/* Palo & Palo: ingreso con Google y permisos de cada estudiante (Firebase).

   Documentos en Firestore:
   - estudiantes/{uid}   datos que completa el estudiante en registro.html
   - accesos/{uid}       cursos habilitados; solo los cambia un administrador
   - admins/{correo}     administradores; se crean a mano en la consola de Firebase
   - docentes/{correo}   cursos que da cada docente; solo los cambia un administrador
   - cursos/{codigo}     programa del curso, sin links; solo lo lee quien tiene ese curso o lo da
     - clases/{n}        link en vivo, contenidos y materiales de cada clase; se abre con la evaluación anterior
     - indice/programa   evaluaciones del curso y cuál exige cada clase
     - evaluaciones/{n}  preguntas de la evaluación de la clase n
       - envios/{uid}    respuestas de cada estudiante; se envían una sola vez
     - claves/{n}        respuestas correctas; el estudiante las ve después de enviar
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
  function ahora() { return firebase.firestore.FieldValue.serverTimestamp(); }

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

  // Sin bloqueos: los administradores en todos los cursos y el docente en los suyos
  function sinBloqueo(s, codigo) { return s.admin || s.clases.indexOf(codigo) >= 0; }

  /* Suma a un curso lo que esta persona puede ver de cada clase. En las clases bloqueadas la fila lleva
     "requiere": la clase cuya evaluación falta enviar. */
  function conClases(s, c) {
    var codigo = c.materia.codigo, ruta = 'cursos/' + codigo, libre = sinBloqueo(s, codigo);
    return datos(ruta + '/indice/programa').catch(sinPermiso(null)).then(function (indice) {
      var evals = (indice && indice.evaluaciones) || [], requiere = (indice && indice.requiere) || {}, enviadas = {};
      return Promise.all(libre ? [] : evals.map(function (e) {
        return datos(ruta + '/evaluaciones/' + e.clase + '/envios/' + s.uid).then(function (x) { if (x) enviadas[e.clase] = x.enviado.toDate(); });
      })).then(function () {
        var falta = function (n) { return !libre && requiere[n] && !enviadas[requiere[n]] ? requiere[n] : ''; };
        // Los cursos publicados antes de las evaluaciones traen todo en un solo documento
        var detalle = !c.porClase ? Promise.resolve({})
          : libre ? db.collection(ruta + '/clases').get().then(porId)
          : Promise.all(c.clases.map(function (f) {
              return falta(f.clase) ? null : datos(ruta + '/clases/' + f.clase).catch(sinPermiso(null));
            })).then(function (l) { var o = {}; l.forEach(function (d, i) { if (d) o[c.clases[i].clase] = d; }); return o; });
        return detalle.then(function (d) {
          var visible = function (f) { return !falta(f.clase); }, r = Object.assign({}, c);
          r.clases = c.clases.map(function (f) {
            return visible(f) ? (d[f.clase] || {}).clase || f : Object.assign({}, f, { contenidos: '', 'link en vivo': '', requiere: falta(f.clase) });
          });
          r.materiales = c.materiales.filter(visible);
          r.entregas = c.entregas.map(function (f) { return visible(f) ? f : Object.assign({}, f, { link: '' }); });
          Object.keys(d).forEach(function (n) {
            r.materiales = r.materiales.concat(d[n].materiales);
            r.entregas = r.entregas.concat(d[n].entregas);
          });
          r.evaluaciones = evals.map(function (e) {
            return Object.assign({}, e, { codigo: codigo, abre: e.abre ? e.abre.toDate() : null, cierra: e.cierra ? e.cierra.toDate() : null, enviada: enviadas[e.clase] || null });
          });
          return r;
        });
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
    'permission-denied': 'Falta pegar las reglas nuevas en Firebase. No se cambió nada en la web.',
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
      return /^(index|materia|perfil|docentes|docente|evaluacion|evaluaciones|panel|registro)\.html([?#].*)?$/.test(v) ? v : 'index.html';
    },

    // Contenido que esta persona puede ver, con la misma forma que las pestañas de la hoja
    contenido: function (s) {
      var cursos = s.admin
        ? db.collection('cursos').get().then(function (q) { return q.docs.map(function (d) { return d.data(); }); })
        : Promise.all(s.cursos.concat(s.clases.filter(function (c) { return s.cursos.indexOf(c) < 0; })).map(function (c) { return datos('cursos/' + c); }));
      cursos = cursos.then(function (l) { return Promise.all(l.filter(Boolean).map(function (c) { return conClases(s, c); })); });
      return Promise.all([cursos, datos('general/docentes'), datos('general/feriados')]).then(function (r) {
        var h = { Materias: [], Clases: [], Materiales: [], Entregas: [], Evaluaciones: [], Docentes: (r[1] && r[1].filas) || [], Feriados: (r[2] && r[2].filas) || [] };
        r[0].sort(function (a, b) { return a.orden - b.orden; }).forEach(function (c) {
          h.Materias.push(c.materia);
          h.Clases = h.Clases.concat(c.clases);
          h.Materiales = h.Materiales.concat(c.materiales);
          h.Entregas = h.Entregas.concat(c.entregas);
          h.Evaluaciones = h.Evaluaciones.concat(c.evaluaciones);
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

    // ---------- Evaluaciones ----------
    sinBloqueo: sinBloqueo,
    // Preguntas de una evaluación y, si ya se envió, las respuestas del estudiante y las correctas
    evaluacion: function (s, codigo, clase) {
      var ruta = 'cursos/' + codigo;
      return Promise.all([datos(ruta + '/evaluaciones/' + clase), datos(ruta + '/evaluaciones/' + clase + '/envios/' + s.uid)]).then(function (r) {
        var e = r[0] || {}, o = { preguntas: e.preguntas || [], indicaciones: e.indicaciones || '', envio: r[1], respuestas: [] };
        if (!r[1]) return o;
        return datos(ruta + '/claves/' + clase).then(function (k) { o.respuestas = (k && k.respuestas) || []; return o; });
      });
    },
    enviarEvaluacion: function (s, codigo, clase, respuestas) {
      return db.doc('cursos/' + codigo + '/evaluaciones/' + clase + '/envios/' + s.uid).set({ respuestas: respuestas, enviado: ahora() });
    },
    // Para el docente: { '1': { nombre, preguntas, …, respuestas: [], envios: { uid: {…} } } }
    evaluaciones: function (codigo) {
      var ruta = 'cursos/' + codigo;
      return Promise.all([db.collection(ruta + '/evaluaciones').get().then(porId), db.collection(ruta + '/claves').get().then(porId)]).then(function (r) {
        return Promise.all(Object.keys(r[0]).map(function (n) {
          return db.collection(ruta + '/evaluaciones/' + n + '/envios').get().then(function (q) {
            Object.assign(r[0][n], { respuestas: (r[1][n] || {}).respuestas || [], envios: porId(q) });
          });
        })).then(function () { return r[0]; });
      });
    },
    alumnos: function (codigo) { return db.collection('cursos/' + codigo + '/alumnos').get().then(porId); },
    guardarEvaluacion: function (codigo, clase, e, respuestas) {
      var lote = db.batch(), ruta = 'cursos/' + codigo;
      lote.set(db.doc(ruta + '/evaluaciones/' + clase), Object.assign({ actualizado: ahora() }, e));
      lote.set(db.doc(ruta + '/claves/' + clase), { respuestas: respuestas });
      return lote.commit().then(function () { return A.actualizarIndice(codigo); });
    },
    // Borra también lo enviado: si no, una evaluación nueva en esa clase figuraría como hecha
    borrarEvaluacion: function (codigo, clase) {
      var ruta = 'cursos/' + codigo, ev = db.doc(ruta + '/evaluaciones/' + clase);
      return ev.collection('envios').get().then(function (q) {
        var lote = db.batch();
        q.forEach(function (d) { lote.delete(d.ref); });
        lote.delete(ev);
        lote.delete(db.doc(ruta + '/claves/' + clase));
        return lote.commit();
      }).then(function () { return A.actualizarIndice(codigo); });
    },
    // Rehace qué evaluación exige cada clase. Va después de cualquier cambio en las clases o en las evaluaciones.
    actualizarIndice: function (codigo) {
      var ruta = 'cursos/' + codigo;
      return Promise.all([datos(ruta), db.collection(ruta + '/evaluaciones').get().then(porId)]).then(function (r) {
        var p = PYP.cadena(r[0].clases, Object.keys(r[1]));
        return db.doc(ruta + '/indice/programa').set({
          requiere: p.requiere, actualizado: ahora(),
          evaluaciones: p.evaluaciones.map(function (n) {
            var e = r[1][n];
            return { clase: n, nombre: e.nombre, abre: e.abre, cierra: e.cierra, preguntas: e.preguntas.length };
          })
        });
      });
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
      var codigos = Object.keys(porCurso);
      return db.collection('cursos').get().then(function (q) {
        return Promise.all(q.docs.map(function (d) { return d.ref.collection('clases').get(); })).then(function (l) {
          var viejas = []; l.forEach(function (x) { viejas = viejas.concat(x.docs); });
          return [q, viejas];
        });
      }).then(function (r) {
        var q = r[0];
        var lote = db.batch(), ahora = firebase.firestore.FieldValue.serverTimestamp();
        q.forEach(function (d) { if (!porCurso[d.id]) lote.delete(d.ref); });
        r[1].forEach(function (d) { lote.delete(d.ref); });
        codigos.forEach(function (c) {
          lote.set(db.doc('cursos/' + c), porCurso[c].curso);
          Object.keys(porCurso[c].clases).forEach(function (n) { lote.set(db.doc('cursos/' + c + '/clases/' + n), porCurso[c].clases[n]); });
        });
        lote.set(db.doc('general/catalogo'), { cursos: catalogo, actualizado: ahora });
        lote.set(db.doc('general/docentes'), { filas: h.Docentes });
        lote.set(db.doc('general/feriados'), { filas: h.Feriados });
        return lote.commit();
      }).then(function () { return Promise.all(codigos.map(A.actualizarIndice)); });
    },
    ultimaPublicacion: function () { return datos('general/catalogo').then(function (c) { return c && c.actualizado ? c.actualizado.toDate() : null; }); }
  };
})();
