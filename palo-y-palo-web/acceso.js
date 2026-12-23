/* Palo & Palo: ingreso con Google y permisos de cada estudiante (Firebase).

   Documentos en Firestore:
   - estudiantes/{uid}   datos que completa el estudiante en registro.html
   - accesos/{uid}       cursos habilitados; solo los cambia un administrador
   - admins/{correo}     administradores; se crean a mano en la consola de Firebase
   - cursos/{codigo}     clases, links y materiales; solo los lee quien tiene ese curso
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

  // Quién entró y qué tiene habilitado. Sin sesión devuelve null.
  function sesion() {
    if (!configurado) return Promise.reject(new Error('Falta completar firebase-config.js'));
    return new Promise(function (ok, mal) {
      var soltar = auth.onAuthStateChanged(function (u) { soltar(); ok(u); }, mal);
    }).then(function (u) {
      if (!u) return null;
      return Promise.all([datos('admins/' + u.email), datos('estudiantes/' + u.uid), datos('accesos/' + u.uid)]).then(function (r) {
        return {
          uid: u.uid, correo: u.email, nombreGoogle: u.displayName || '',
          admin: !!r[0], perfil: r[1], cursos: (r[2] && r[2].cursos) || []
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
       (o es administrador). A los demás los lleva a ingresar.html. */
    exigir: function () {
      if (!configurado) { A.irAIngresar(); return new Promise(function () {}); }
      return sesion().then(function (s) {
        if (s && (s.admin || (s.perfil && s.cursos.length))) return s;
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
      return /^(index|materia|perfil|docentes|panel|registro)\.html([?#].*)?$/.test(v) ? v : 'index.html';
    },

    // Contenido que esta persona puede ver, con la misma forma que las pestañas de la hoja
    contenido: function (s) {
      var cursos = s.admin
        ? db.collection('cursos').get().then(function (q) { return q.docs.map(function (d) { return d.data(); }); })
        : Promise.all(s.cursos.map(function (c) { return datos('cursos/' + c); }));
      return Promise.all([cursos, datos('general/docentes'), datos('general/feriados')]).then(function (r) {
        var h = { Materias: [], Clases: [], Materiales: [], Entregas: [], Docentes: (r[1] && r[1].filas) || [], Feriados: (r[2] && r[2].filas) || [] };
        r[0].filter(Boolean).sort(function (a, b) { return a.orden - b.orden; }).forEach(function (c) {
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
