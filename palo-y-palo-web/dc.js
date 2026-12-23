/* Palo & Palo: pequeño motor que dibuja cada página a partir de su <template id="dc">.
   Soporta {{ valor }}, <sc-for>, <sc-if>, eventos (onClick, onSubmit, onChange) y setState. */
(function () {
  var tpl = document.getElementById('dc');
  var code = document.querySelector('script[type="text/x-dc"]');
  if (!tpl) return;

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (patch) {
    for (var k in patch) this.state[k] = patch[k];
    draw();
  };

  var Component = code
    ? new Function('DCLogic', code.textContent + '\nreturn Component;')(DCLogic)
    : DCLogic;
  var comp = new Component({});

  // Mover <helmet> (fuentes y estilos) al <head> una sola vez
  var frag = tpl.content.cloneNode(true);
  var helmet = frag.querySelector('helmet');
  var body = document.createElement('div');
  if (helmet) { while (helmet.firstChild) document.head.appendChild(helmet.firstChild); helmet.remove(); }
  while (frag.firstChild) body.appendChild(frag.firstChild);

  var root = document.createElement('div');
  tpl.parentNode.insertBefore(root, tpl);

  var ONE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  var ANY = /\{\{\s*([^}]+?)\s*\}\}/g;

  function look(expr, scope) {
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    var parts = expr.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function text(expr, scope) { var v = look(expr, scope); return v == null ? '' : String(v); }

  function walk(node, scope) {
    var kids = Array.prototype.slice.call(node.childNodes);
    kids.forEach(function (n) {
      if (n.nodeType === 3) {
        if (n.nodeValue.indexOf('{{') > -1) n.nodeValue = n.nodeValue.replace(ANY, function (_, e) { return text(e, scope); });
        return;
      }
      if (n.nodeType !== 1) return;
      var tag = n.tagName.toLowerCase();
      if (tag === 'sc-for') {
        var m = ONE.exec(n.getAttribute('list') || ''), list = m ? look(m[1], scope) || [] : [];
        var as = n.getAttribute('as') || 'item';
        list.forEach(function (item, i) {
          var s = Object.create(scope); s[as] = item; s.index = i;
          var box = document.createElement('div');
          Array.prototype.forEach.call(n.childNodes, function (c) { box.appendChild(c.cloneNode(true)); });
          walk(box, s);
          while (box.firstChild) node.insertBefore(box.firstChild, n);
        });
        n.remove();
        return;
      }
      if (tag === 'sc-if') {
        var mi = ONE.exec(n.getAttribute('value') || '');
        if (mi && look(mi[1], scope)) {
          walk(n, scope);
          while (n.firstChild) node.insertBefore(n.firstChild, n);
        }
        n.remove();
        return;
      }
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        if (a.value.indexOf('{{') < 0) return;
        var one = ONE.exec(a.value);
        if (one && a.name.indexOf('on') === 0) {
          var fn = look(one[1], scope);
          n.removeAttribute(a.name);
          if (typeof fn === 'function') n.addEventListener(a.name.slice(2), fn);
          return;
        }
        if (one && (a.name === 'checked' || a.name === 'disabled')) {
          if (look(one[1], scope)) n.setAttribute(a.name, ''); else n.removeAttribute(a.name);
          return;
        }
        n.setAttribute(a.name, a.value.replace(ANY, function (_, e) { return text(e, scope); }));
      });
      walk(n, scope);
    });
  }

  var first = true;
  function draw() {
    // Guardar lo que el usuario ya escribió en los formularios
    var saved = Array.prototype.map.call(root.querySelectorAll('input,select,textarea'), function (el) {
      return { id: el.id, type: el.type, value: el.value, checked: el.checked };
    });
    var focusId = document.activeElement && document.activeElement.id;
    var out = body.cloneNode(true);
    walk(out, comp.renderVals ? comp.renderVals() : {});
    root.innerHTML = '';
    while (out.firstChild) root.appendChild(out.firstChild);
    var now = root.querySelectorAll('input,select,textarea');
    Array.prototype.forEach.call(now, function (el, i) {
      // Por id cuando lo tiene; por posición solo si la cantidad de campos no cambió
      var s = el.id ? saved.filter(function (x) { return x.id === el.id; })[0] : saved.length === now.length ? saved[i] : null;
      if (!s || s.type !== el.type || s.type === 'file') return;
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = s.checked; else el.value = s.value;
    });
    if (focusId && document.getElementById(focusId)) document.getElementById(focusId).focus();
    if (first) {
      first = false;
      if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
    }
  }
  draw();
})();
