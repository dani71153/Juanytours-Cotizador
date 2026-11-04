// =============================================
//  JUANYTOURS — COTIZADOR
//  app.js — Lógica principal + TabManager + Biblioteca
// =============================================

// Estado del editor (cotización actualmente visible)
const cot = {
  // El abono (plantilla Herrera) se guarda SIEMPRE en pesos, como los
  // importes: la vista en dólares lo muestra convertido.
  abono: 0,
  abonos: [],
  items: []     // tipo 'item': { id, type, desc, cantidad, monto, formula, tipo }
                //   formula: texto tal como se escribió ('1500+10%'), vacío
                //   si el importe se puso como número — ver js/formula.js
                // tipo 'nota': { id, type, texto }
};

let contadorFilas = 0;
const filasSeleccionadas = new Set();
let arrastreFilas = null;

// =============================================
//  INIT
// =============================================
document.addEventListener('DOMContentLoaded', async () => {
  if (!window.PERFILES && !window.EMPRESA) {
    alert('No se pudo cargar data/empresa.js'); return;
  }

  Perfiles.iniciar();             // ← elige empresa activa + aplica overrides
  montarDocumento();              // ← el markup viene de js/plantilla.js
  poblarEmpresa(window.EMPRESA);
  iniciarListeners();             // ← después de montar: engancha nodos del documento
  await _sincronizarContador();   // ← inicializa el contador de numeración
  await TabManager.init();
});

// =============================================
//  PERFILES DE EMPRESA
//  Cada perfil trae sus datos y su plantilla.
//  Los overrides de EmpresaCfg se guardan por perfil.
// =============================================
const Perfiles = {
  KEY: 'jt_perfil_activo',

  lista() {
    return Object.entries(window.PERFILES || {}).map(([id, p]) => ({
      id,
      nombre:    p.nombre || id,
      plantilla: p.plantilla || 'clasica',
      logo:      p.empresa?.logo || '',
      razon:     p.empresa?.nombre || ''
    }));
  },

  activoId() {
    const guardado = localStorage.getItem(this.KEY);
    if (guardado && window.PERFILES?.[guardado]) return guardado;
    return window.PERFIL_DEFECTO || Object.keys(window.PERFILES || {})[0];
  },

  plantilla() {
    return window.EMPRESA?.plantilla || 'clasica';
  },

  // Deja window.EMPRESA apuntando al perfil pedido (sin tocar el DOM)
  _resolver(id) {
    const P = window.PERFILES || {};
    const perfil = P[id] || P[window.PERFIL_DEFECTO] || Object.values(P)[0];
    window.EMPRESA = perfil;
    return perfil;
  },

  // Carga el perfil al arrancar
  iniciar() {
    const id = this.activoId();
    this._resolver(id);
    EmpresaCfg.base('empresa', 'rnc');   // fija la copia intacta de empresa.js
    EmpresaCfg.aplicarGuardado();
    return id;
  },

  // Deja el perfil activo y vuelve a montar el documento con su
  // plantilla. No conserva lo escrito: eso lo decide quien llama.
  async _aplicar(id) {
    localStorage.setItem(this.KEY, id);
    this._resolver(id);
    EmpresaCfg.aplicarGuardado();
    montarDocumento();
    poblarEmpresa(window.EMPRESA);
    iniciarListenersDocumento();
    await _sincronizarContador();   // cada empresa tiene su propia numeración
  },

  // Cambia de empresa conservando lo que el usuario ya escribió
  async cambiar(id) {
    if (!window.PERFILES?.[id] || id === this.activoId()) return;
    await TabManager._autoGuardar();

    const estado = capturarEstado();
    await this._aplicar(id);
    restaurarEstado(estado);

    renderModalOpciones();
    mostrarToast('✓ Empresa: ' + (window.EMPRESA.nombre || id));
  },

  // Deja listo un perfil para una cotización nueva (sin estado previo)
  async seleccionar(id) {
    if (!window.PERFILES?.[id]) return;
    await this._aplicar(id);
  },

  // Al abrir una cotización guardada: si se creó con otra empresa,
  // se cambia para que salga con su plantilla original.
  async asegurar(id) {
    if (!id || !window.PERFILES?.[id] || id === this.activoId()) return false;
    await this._aplicar(id);
    return true;
  }
};

// =============================================
//  MODAL: ELEGIR EMPRESA AL CREAR UNA COTIZACIÓN
// =============================================
function nuevaCotizacion() {
  const perfiles = Perfiles.lista();

  // Con una sola empresa configurada no tiene sentido preguntar
  if (perfiles.length < 2) { TabManager.nuevaTab(); return; }

  const cont = document.getElementById('perfil-opciones');
  if (!cont) { TabManager.nuevaTab(); return; }

  const activo = Perfiles.activoId();
  cont.innerHTML = perfiles.map(p => {
    const inicial = (p.nombre || '?').trim().charAt(0).toUpperCase();
    const marca = p.logo
      ? `<img src="${escHTML(p.logo)}" alt="" onerror="this.remove()" />
         <span class="po-inicial">${escHTML(inicial)}</span>`
      : `<span class="po-inicial">${escHTML(inicial)}</span>`;
    const desc = p.plantilla === 'laps'
      ? 'Columnas UD. M y TOTAL &middot; pie de firmas'
      : p.plantilla === 'hcl'
      ? 'Factura con contenedor, puerto y abono'
      : 'Exento / gravado &middot; total en USD';
    return `
    <button class="perfil-opcion${p.id === activo ? ' perfil-opcion-activa' : ''}"
            onclick="crearCotizacionCon('${p.id}')">
      <span class="po-marca">${marca}</span>
      <span class="po-texto">
        <span class="po-fila">
          <span class="po-nombre">${escHTML(p.nombre)}</span>
          ${p.id === activo ? '<span class="po-badge">Última usada</span>' : ''}
        </span>
        <span class="po-desc">${desc}</span>
      </span>
      <span class="po-flecha">&#8250;</span>
    </button>`;
  }).join('');

  document.getElementById('modal-perfil')?.classList.add('visible');
}

function cerrarModalPerfil() {
  document.getElementById('modal-perfil')?.classList.remove('visible');
}

async function crearCotizacionCon(id) {
  cerrarModalPerfil();

  // Guardar la cotización abierta antes de tocar el documento:
  // seleccionar() lo remonta y perderíamos lo que hubiera dentro.
  await TabManager._autoGuardar();

  if (id !== Perfiles.activoId()) await Perfiles.seleccionar(id);

  await TabManager.nuevaTab(null, null, true);
}

function cambiarPerfil(id) { Perfiles.cambiar(id); }

// =============================================
//  MONTAJE DEL DOCUMENTO
//  El markup vive en js/plantilla.js y lo comparten
//  el editor y la exportación a HTML. Se monta una
//  sola vez: después los valores se escriben campo a
//  campo (setCE) para no perder el cursor al escribir.
// =============================================
function montarDocumento() {
  const cont = document.getElementById('documento');
  if (!cont) return;
  if (typeof Plantilla === 'undefined') {
    console.error('[Documento] No se pudo cargar js/plantilla.js');
    return;
  }
  const E = window.EMPRESA || {};
  const pl = E.plantilla || 'clasica';
  const botonAbono = document.getElementById('btn-agregar-abono');
  if (botonAbono) botonAbono.hidden = pl !== 'clasica';
  cont.innerHTML = Plantilla.interior({
    modo:      'editor',
    plantilla: pl,
    estado:    {},
    empresa:   E.empresa,
    banco:     E.banco,
    fiscal:    E.fiscal,
    defectos:  E.defectos,
    logo:      E.empresa?.logo || ''
  });
  // La clase de plantilla vive en el contenedor, junto a las sin-*.
  // Se quitan TODAS las pl-* (y no una lista escrita a mano) para que
  // agregar una plantilla nueva no deje dos activas a la vez.
  [...cont.classList].filter(c => c.startsWith('pl-')).forEach(c => cont.classList.remove(c));
  cont.classList.add('pl-' + pl);

  // Deja lista la regla @page y el ancho en pantalla. En el primer
  // montaje fija el valor por defecto; en los siguientes conserva
  // el que ya tuviera el contenedor.
  const h = cont.dataset.hoja || HOJA_DEFECTO;
  aplicarHoja(h, cont.dataset.orientacion || 'portrait');
  aplicarEscalaImpresion(cont.dataset.escala || 'compacto');
}

// =============================================
//  DATOS DE EMPRESA
// =============================================
function poblarEmpresa(e) {
  const em = e.empresa, ba = e.banco, fi = e.fiscal, nu = e.numeracion;

  setImg('doc-logo', em.logo || '');
  setImg('nav-logo', em.logo || '');

  setText('doc-empresa-nombre', em.nombre   || '');
  setText('doc-empresa-dir',    em.direccion || '');
  setText('doc-empresa-ciudad', em.ciudad   || '');
  setText('doc-empresa-tel',    em.telefono ? 'Teléfono: ' + em.telefono : '');
  const etqRnc = em.rncLabel || 'RNC';
  setText('doc-empresa-rnc',    em.rnc      ? etqRnc + ': ' + em.rnc : '');
  setText('lbl-rnc-pago',       etqRnc);

  setText('doc-itbis-pct',    fi.itbisPorcentaje   || 18);
  setText('doc-moneda-ext',   fi.monedaExtranjera  || 'USD');
  setText('lbl-moneda-local', fi.monedaLocal        || 'DOP');
  setText('lbl-moneda-ext',   fi.monedaExtranjera  || 'USD');

  setText('doc-pague-a',      ba.pagueA   || em.nombre);
  setText('doc-rnc-pago',     em.rnc      || '');

  // Guardar defaults para nuevas cotizaciones
  window._DEFAULTS = {
    tasaOficial: fi.tipoCambioDefault || 60.65,
    // ?? y no ||: un prefijo vacío es válido (LAPS numera sin prefijo)
    prefijo:     nu.prefijo   ?? 'COT-',
    siguiente:   nu.siguiente || 1,
    manual:      !!nu.manual,
    itbis:       fi.itbisPorcentaje || 18
  };

  renderBanco(ba, em);
}

function renderBanco(ba, em) {
  em = em || window.EMPRESA?.empresa || {};

  const c = document.getElementById('bloque-cuentas');
  if (c) c.innerHTML = Plantilla.cuentas(ba);

  // #doc-banco-nombre es un solo dato en la plantilla clásica, pero en
  // LAPS es el contenedor de TODAS las líneas bancarias (banco, cuenta,
  // páguese a, RNC). Escribir ahí sólo el nombre borraba las demás.
  const n = document.getElementById('doc-banco-nombre');
  if (!n) return;
  if (n.classList.contains('laps-banco-lineas')) {
    n.innerHTML = Plantilla.lineasBanco(ba, em, em.rncLabel || 'RNC');
  } else {
    n.textContent = ba.nombre || '';
  }
}

// =============================================
//  CONFIGURACIÓN DE EMPRESA / BANCO EDITABLE
//  Guarda overrides en localStorage y los aplica
//  sobre window.EMPRESA (data/empresa.js queda intacto).
//
//  Un override en blanco NO tapa el dato de data/empresa.js: si se
//  guardaba vacío (por ejemplo al aplicar el formulario con un campo
//  sin llenar), ese dato desaparecía del documento para siempre y no
//  había forma de notarlo — era lo que hacía desaparecer la cuenta
//  bancaria de LAPS. Vacío significa "usa el valor de empresa.js".
// =============================================
const EmpresaCfg = {
  KEY: 'jt_empresa_cfg',

  // Campos editables: id del input → ruta dentro de window.EMPRESA
  CAMPOS: {
    'opc-emp-rnc':      ['empresa', 'rnc'],
    'opc-emp-rnc-lbl':  ['empresa', 'rncLabel'],
    'opc-ban-pague':    ['banco',   'pagueA'],
    'opc-ban-nombre':   ['banco',   'nombre'],
    'opc-ban-usd-lbl':  ['banco',   'cuentaUSDLabel'],
    'opc-ban-usd':      ['banco',   'cuentaUSD'],
    'opc-ban-iban-usd': ['banco',   'ibanUSD'],
    'opc-ban-dop-lbl':  ['banco',   'cuentaDOPLabel'],
    'opc-ban-dop':      ['banco',   'cuentaDOP'],
    'opc-ban-iban-dop': ['banco',   'ibanDOP'],
    'opc-ban-swift':    ['banco',   'swift'],
    // Pie de firmas: sólo lo usa la plantilla LAPS
    'opc-emp-vendedor': ['defectos', 'vendedor'],
    'opc-emp-valido':   ['defectos', 'validoHasta']
  },

  // Todos los overrides, indexados por perfil
  leerTodo() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || '{}') || {}; }
    catch (e) { return {}; }
  },

  leer() {
    return this.leerTodo()[Perfiles.activoId()] || {};
  },

  // Valor original de data/empresa.js, sin overrides encima.
  // Hace falta una copia intacta porque aplicarGuardado() escribe
  // sobre los objetos de window.PERFILES: sin ella, quitar un
  // override no devolvería el valor de partida.
  base(sec, key) {
    if (!window.PERFILES_BASE) {
      try { window.PERFILES_BASE = JSON.parse(JSON.stringify(window.PERFILES || {})); }
      catch (e) { window.PERFILES_BASE = {}; }
    }
    return window.PERFILES_BASE[Perfiles.activoId()]?.[sec]?.[key];
  },

  // Mezcla el override guardado sobre window.EMPRESA
  aplicarGuardado() {
    const cfg = this.leer();
    const E   = window.EMPRESA;
    if (!E) return;
    Object.values(this.CAMPOS).forEach(([sec, key]) => {
      const guardado = cfg[sec]?.[key];
      // Vacío = sin override: manda el valor de data/empresa.js
      const val = (guardado === undefined || String(guardado).trim() === '')
        ? this.base(sec, key)
        : guardado;
      if (val === undefined) return;
      E[sec] = E[sec] || {};        // p.ej. "defectos" no existe en todos los perfiles
      E[sec][key] = val;
    });
  },

  // Cambia un solo campo y lo persiste. Lo usa la sincronización
  // bidireccional del vendedor: lo que se escribe en el documento
  // pasa a ser el defecto de la empresa.
  fijar(sec, key, valor) {
    const E   = window.EMPRESA || {};
    const val = String(valor == null ? '' : valor).trim();
    E[sec] = E[sec] || {};
    E[sec][key] = val === '' ? (this.base(sec, key) ?? '') : val;
    try {
      const todo = this.leerTodo();
      const id   = Perfiles.activoId();
      const cfg  = todo[id] || {};
      cfg[sec] = cfg[sec] || {};
      if (val === '') delete cfg[sec][key];   // vacío = sin override
      else            cfg[sec][key] = val;
      todo[id] = cfg;
      localStorage.setItem(this.KEY, JSON.stringify(todo));
    } catch (e) { console.warn('[EmpresaCfg] No se pudo guardar:', e); }
  },

  // Vuelca los valores actuales en los inputs del modal
  poblarInputs() {
    const E = window.EMPRESA || {};
    Object.entries(this.CAMPOS).forEach(([id, [sec, key]]) => {
      const inp = document.getElementById(id);
      if (inp) inp.value = E[sec]?.[key] ?? '';
    });
  },

  // Lee los inputs, persiste y refresca el documento.
  // Sólo se guardan los campos con contenido: dejar uno en blanco
  // equivale a quitarle el override y volver a data/empresa.js.
  guardarDesdeInputs() {
    const cfg = {};
    const E   = window.EMPRESA || {};
    Object.entries(this.CAMPOS).forEach(([id, [sec, key]]) => {
      const inp = document.getElementById(id);
      if (!inp) return;
      const val  = inp.value.trim();
      const base = this.base(sec, key);
      E[sec] = E[sec] || {};
      if (val === '') {
        E[sec][key] = base !== undefined ? base : '';
      } else {
        (cfg[sec] = cfg[sec] || {})[key] = val;
        E[sec][key] = val;
      }
    });
    try {
      const todo = this.leerTodo();
      todo[Perfiles.activoId()] = cfg;
      localStorage.setItem(this.KEY, JSON.stringify(todo));
    } catch (e) { console.warn('[EmpresaCfg] No se pudo guardar:', e); }
    poblarEmpresa(E);
  },

  // Descarta los overrides y recarga los valores de data/empresa.js
  // Descarta sólo los overrides del perfil activo
  restablecer() {
    const todo = this.leerTodo();
    delete todo[Perfiles.activoId()];
    localStorage.setItem(this.KEY, JSON.stringify(todo));
    return true;
  }
};

function guardarEmpresaOpciones() {
  // Defectos que había ANTES de guardar: si el documento sigue
  // mostrando uno de ellos es porque lo heredó, así que toca
  // actualizarlo. Sólo se respeta lo que se escribió a mano.
  const antes = { ...(window.EMPRESA?.defectos || {}) };

  EmpresaCfg.guardarDesdeInputs();

  const def = window.EMPRESA?.defectos || {};
  _heredarDefecto('doc-vendedor',     antes.vendedor,    def.vendedor);
  _heredarDefecto('doc-valido-hasta', antes.validoHasta, def.validoHasta);

  const inp = document.getElementById('opc-prox-numero');
  if (inp && inp.value !== '') fijarProximoNumero(inp.value);

  renderProximoNumero();
  mostrarToast('✓ Datos de empresa aplicados');
}

// Pone el nuevo defecto en un campo del documento salvo que el
// usuario haya escrito ahí algo distinto del defecto anterior.
function _heredarDefecto(id, defViejo, defNuevo) {
  if (!defNuevo) return;
  const actual = getCE(id);
  if (!actual || actual === String(defViejo || '').trim()) setCE(id, defNuevo);
}

function restablecerEmpresaOpciones() {
  if (!confirm('¿Restablecer el RNC y los datos bancarios a los valores originales de empresa.js? Se recargará la página.')) return;
  EmpresaCfg.restablecer();
  location.reload();
}

// =============================================
//  VISIBILIDAD DE ELEMENTOS DEL DOCUMENTO
//  Cada clave añade la clase "sin-<clave>" al
//  documento: se atenúa en pantalla y desaparece
//  al imprimir / exportar. El dato nunca se borra.
// =============================================
const OPC_VIS = ['tasa', 'numero', 'ref', 'ncf', 'excento', 'gravado', 'itbis', 'dop', 'usd', 'iban', 'swift', 'firmas', 'notas', 'numerar'];

// Lee el estado de visibilidad actual desde las clases del documento
function leerOpcionesVis() {
  const doc = document.getElementById('documento');
  const o   = {};
  OPC_VIS.forEach(k => { o[k] = !!doc?.classList.contains('sin-' + k); });
  return o;
}

// Aplica un objeto de visibilidad al documento
function aplicarOpcionesVis(ocultar) {
  const doc = document.getElementById('documento');
  if (!doc) return;
  const o = ocultar || {};
  OPC_VIS.forEach(k => doc.classList.toggle('sin-' + k, k === 'numerar' ? o[k] !== false : !!o[k]));
  renderFilas();
}

function toggleOpcion(clave) {
  const doc = document.getElementById('documento');
  if (!doc || !OPC_VIS.includes(clave)) return;
  if (clave === 'numerar') _syncItemsDesdeDOM();
  doc.classList.toggle('sin-' + clave);
  if (clave === 'numerar') renderFilas();
  actualizarTogglesOpciones();
  TabManager.marcarSinGuardar();
}

// Atajos de la sección de totales.
//  · uniforme → oculta el desglose y deja sólo el total en moneda local
//  · desglose → vuelve a mostrarlo todo
function aplicarPresetTotales(preset) {
  const doc = document.getElementById('documento');
  if (!doc) return;
  const uniforme = preset === 'uniforme';

  ['excento', 'gravado', 'itbis'].forEach(k => doc.classList.toggle('sin-' + k, uniforme));
  doc.classList.remove('sin-dop');                 // el total siempre se ve
  if (!uniforme) doc.classList.remove('sin-usd');  // desglose = todo visible

  actualizarTogglesOpciones();
  TabManager.marcarSinGuardar();
}

// Refresca el texto/color de todos los botones del modal
function actualizarTogglesOpciones() {
  const vis = leerOpcionesVis();
  const numerar = document.getElementById('opc-numerar');
  if (numerar) numerar.checked = !vis.numerar;
  OPC_VIS.forEach(k => {
    const btn = document.getElementById('opc-toggle-' + k);
    if (!btn) return;
    btn.textContent = vis[k] ? 'Oculto' : 'Visible';
    btn.className   = 'opc-toggle ' + (vis[k] ? 'opc-toggle-off' : 'opc-toggle-on');
  });

  const exp = document.getElementById('opc-explica-totales');
  if (exp) {
    const uniforme = vis.excento && vis.gravado && vis.itbis;
    const sinTotal = vis.dop && vis.usd;
    exp.textContent = sinTotal
      ? '⚠ Ocultaste los dos totales: el documento saldrá sin importe final.'
      : uniforme
        ? 'Modo total uniforme: sólo se imprime el TOTAL. El ITBIS se sigue calculando y está incluido en el monto.'
        : 'Lo que ocultes desaparece del PDF y del HTML exportado, pero se sigue sumando al TOTAL.';
  }
}

// ── Etiqueta de identificación del cliente (RNC / CÉDULA / …) ──
// Es un valor por cotización: una persona física lleva cédula
// y una empresa lleva RNC, aunque el documento sea el mismo.
function leerEtiquetaIdCliente() {
  const el = document.getElementById('lbl-cli-rnc');
  return (el?.textContent || 'RNC:').replace(/:\s*$/, '').trim() || 'RNC';
}

function aplicarEtiquetaIdCliente(valor) {
  const etq = (valor || 'RNC').trim() || 'RNC';
  setText('lbl-cli-rnc', etq + ':');

  const inp = document.getElementById('doc-cli-rnc');
  if (inp) inp.dataset.placeholder = etq;

  const sel = document.getElementById('opc-sel-idcli');
  if (sel) {
    // Si la etiqueta guardada no está entre las opciones, no forzar el select
    if ([...sel.options].some(o => o.value === etq)) sel.value = etq;
  }
}

function cambiarEtiquetaIdCliente(valor) {
  aplicarEtiquetaIdCliente(valor);
  TabManager.marcarSinGuardar();
}

// Compatibilidad con la versión anterior (botón de tasa)
function toggleOcultarTasa()   { toggleOpcion('tasa'); }
function actualizarToggleTasa() { actualizarTogglesOpciones(); }

// =============================================
//  TAB MANAGER
// =============================================
const TabManager = {
  tabs:      [],   // [{ id, tipo:'biblioteca'|'cotizacion', numero, dbId, sinGuardar }]
  activeId:  'biblioteca',

  async init() {
    this.tabs    = [{ id: 'biblioteca', tipo: 'biblioteca' }];
    this.activeId = 'biblioteca';

    // Intentar restaurar sesión anterior
    const restaurado = await Sesion.restaurar(this);
    if (!restaurado) {
      this.renderTabs();
      this._modoEditor(false);
      await renderBiblioteca();
    }
  },

  // Crear nueva pestaña de cotización
  // yaGuardado: quien llama ya autoguardó la pestaña activa. Hace falta
  // cuando el documento se remontó antes (cambio de empresa), porque
  // entonces capturarEstado() leería un documento ya vaciado.
  async nuevaTab(datos = null, dbId = null, yaGuardado = false) {
    if (!yaGuardado) await this._autoGuardar();

    const tabId  = 'tab-' + Date.now();
    const numero = datos?.numero || _generarNumero();

    this.tabs.push({ id: tabId, tipo: 'cotizacion', numero, dbId, sinGuardar: !dbId });
    await this._activarTab(tabId, datos);
    Sesion.guardar(this.tabs, this.activeId);
  },

  // Activar pestaña
  async activar(tabId) {
    if (tabId === this.activeId) return;
    await this._autoGuardar();
    await this._activarTab(tabId, null);
    Sesion.guardar(this.tabs, this.activeId);
  },

  // Cerrar pestaña
  async cerrar(tabId, e) {
    e.stopPropagation();
    if (this.activeId === tabId) await this._autoGuardar();
    this.tabs = this.tabs.filter(t => t.id !== tabId);
    if (this.activeId === tabId) {
      const prev = this.tabs[this.tabs.length - 1] || this.tabs[0];
      await this._activarTab(prev.id, null);
    } else {
      this.renderTabs();
    }
    Sesion.guardar(this.tabs, this.activeId);
  },

  // Marcar pestaña activa como sin guardar (al editar)
  marcarSinGuardar() {
    const tab = this._tabActivo();
    if (tab && tab.tipo === 'cotizacion') {
      tab.sinGuardar = true;
      this.renderTabs();
      // Guardar borrador en localStorage (debounced 1.5s)
      Borrador.guardar(capturarEstado(), tab.id);
    }
  },

  // Actualizar el título de la pestaña activa
  actualizarNumero(numero) {
    const tab = this._tabActivo();
    if (tab) { tab.numero = numero; this.renderTabs(); }
  },

  // ── Privados ────────────────────────────────
  async _activarTab(tabId, datosIniciales) {
    this.activeId = tabId;
    this.renderTabs();

    if (tabId === 'biblioteca') {
      this._modoEditor(false);
      await renderBiblioteca();
    } else {
      this._modoEditor(true);
      if (datosIniciales) {
        await Perfiles.asegurar(datosIniciales.perfil);   // plantilla con la que se creó
        restaurarEstado(datosIniciales);
      } else {
        // Tab restaurado de sesión: cargar desde IndexedDB si tiene dbId
        const tab = this._tabActivo();
        if (tab?.dbId) {
          try {
            const reg = await CotDB.obtener(tab.dbId);
            if (reg) {
              await Perfiles.asegurar(reg.datos?.perfil);
              restaurarEstado(reg.datos);
              return;
            }
          } catch (e) {
            console.warn('[Tab] Error cargando desde DB:', e);
          }
        }
        iniciarEstadoVacio(tab?.numero);
      }
    }
  },

  async _autoGuardar() {
    const tab = this._tabActivo();
    if (!tab || tab.tipo === 'biblioteca') return;
    try {
      const estado = capturarEstado();
      const meta   = _metaDatos(estado);
      if (tab.dbId) {
        await CotDB.actualizar(tab.dbId, { ...meta, datos: estado });
      } else {
        const id = await CotDB.guardar({ ...meta, datos: estado, estado: 'activa' });
        tab.dbId = id;
      }
      tab.sinGuardar = false;
      this.renderTabs();
      Borrador.limpiar();                              // ya está en IndexedDB, no hace falta el borrador
      Sesion.guardar(this.tabs, this.activeId);        // actualizar referencia de dbId en localStorage
    } catch (err) {
      console.warn('[AutoGuardado] Error:', err);
    }
  },

  _tabActivo() {
    return this.tabs.find(t => t.id === this.activeId);
  },

  _modoEditor(mostrar) {
    const bib  = document.getElementById('bc-bib-acciones');
    const edit = document.getElementById('bc-editor-acciones');
    const pan  = document.getElementById('panel-biblioteca');
    const doc  = document.getElementById('documento');
    if (bib)  bib.style.display  = mostrar ? 'none' : '';
    if (edit) edit.style.display = mostrar ? ''     : 'none';
    if (pan)  pan.style.display  = mostrar ? 'none' : '';
    if (doc)  doc.style.display  = mostrar ? ''     : 'none';
    mostrarSwitchMoneda(mostrar);
  },

  renderTabs() {
    const lista = document.getElementById('tabs-lista');
    lista.innerHTML = '';

    this.tabs.forEach(tab => {
      const el = document.createElement('div');
      el.className = 'tab-item' + (tab.id === this.activeId ? ' activo' : '');
      el.onclick   = () => this.activar(tab.id);

      if (tab.tipo === 'biblioteca') {
        el.classList.add('tab-biblioteca');
        el.innerHTML = '<span class="tab-ico">&#x1F4DA;</span> Biblioteca';
      } else {
        const punto = tab.sinGuardar ? ' <span style="color:#F0A500;font-size:16px">•</span>' : '';
        el.innerHTML = `
          <span class="tab-num">${escHTML(tab.numero || 'Nueva')}${punto}</span>
          <button class="tab-cerrar"
                  onclick="TabManager.cerrar('${tab.id}', event)"
                  title="Cerrar">&#215;</button>`;
      }

      lista.appendChild(el);
    });
  }
};

// =============================================
//  SERIALIZACIÓN DEL EDITOR
// =============================================

// Captura el estado actual del editor a un objeto plano
function capturarEstado() {
  _syncItemsDesdeDOM(); // asegura que cot.items esté actualizado

  return {
    numero:      getCE('doc-numero'),
    tipoDoc:     document.getElementById('sel-tipo-doc')?.value || 'COTIZACIÓN',
    fecha:       document.getElementById('doc-fecha')?.value    || hoy(),
    ref:         getCE('doc-ref'),
    cliente:     getCE('doc-cliente'),
    telCli:      getCE('doc-cli-tel'),
    rncCli:      getCE('doc-cli-rnc'),
    ncf:         getCE('doc-ncf'),
    tipoNcf:     document.getElementById('sel-ncf')?.value || 'NCF',
    items:       JSON.parse(JSON.stringify(cot.items)),
    tasaOficial: typeof TasaCambio !== 'undefined' ? TasaCambio.getOficial() : 60.65,
    tasaFija:    typeof TasaCambio !== 'undefined' ? TasaCambio.getFija()    : null,
    metodo:      getCE('doc-metodo'),
    notas:       getCE('doc-notas'),
    ocultar:     leerOpcionesVis(),
    idCliente:   leerEtiquetaIdCliente(),
    ...leerHoja(),
    escala:      leerEscalaImpresion(),
    // Perfil de empresa con el que se creó (define la plantilla)
    perfil:      Perfiles.activoId(),
    // Campos que sólo usa la plantilla LAPS; en la clásica quedan vacíos
    dirCliente:    getCE('doc-cli-dir'),
    codigoCliente: getCE('doc-cod-cliente'),
    validoHasta:   getCE('doc-valido-hasta'),
    vendedor:      getCE('doc-vendedor'),
    vencimiento:   document.getElementById('doc-vencimiento')?.value || '',
    // Campos que sólo usa la plantilla Herrera (HCL)
    contenedor:    getCE('doc-contenedor'),
    puerto:        getCE('doc-puerto'),
    abono:         cot.abono || 0,
    abonos:        JSON.parse(JSON.stringify(cot.abonos)),
    // Vista activa del documento: es la que se imprime
    moneda:        monedaActiva(),
    // Se conserva por compatibilidad con cotizaciones guardadas antes
    ocultarTasa: document.getElementById('documento')?.classList.contains('sin-tasa') || false
  };
}

// Aplica un estado guardado al editor
function restaurarEstado(datos) {
  filasSeleccionadas.clear();
  limpiarArrastreFilas();
  setCE('doc-numero', datos.numero || '');
  setCE('doc-ref',    datos.ref    || '');
  setCE('doc-cliente',datos.cliente|| '');
  setCE('doc-cli-tel',datos.telCli || '');
  setCE('doc-cli-rnc',datos.rncCli || '');
  setCE('doc-ncf',    datos.ncf    || '');
  cambiarEtiquetaNcf(datos.tipoNcf, false);
  setCE('doc-metodo', datos.metodo || '');
  setCE('doc-notas',  datos.notas  || '');

  // Campos de la plantilla LAPS (inofensivos si no existen)
  setCE('doc-cli-dir',      datos.dirCliente    || '');
  setCE('doc-cod-cliente',  datos.codigoCliente || '');
  setCE('doc-vendedor',     datos.vendedor      || window.EMPRESA?.defectos?.vendedor    || '');
  setCE('doc-valido-hasta', datos.validoHasta   || window.EMPRESA?.defectos?.validoHasta || '');
  const venc = document.getElementById('doc-vencimiento');
  if (venc) venc.value = datos.vencimiento || '';

  // Campos de la plantilla Herrera (inofensivos si no existen)
  const def = window.EMPRESA?.defectos || {};
  setCE('doc-contenedor', datos.contenedor || '');
  setCE('doc-puerto',     datos.puerto ?? def.puerto ?? '');
  cot.abono = parseMonto(datos.abono || 0);
  cot.abonos = Array.isArray(datos.abonos) ? datos.abonos.map(a => ({ fecha: a.fecha || "", referencia: a.referencia || "", monto: Math.max(0, Number(a.monto) || 0) })) : [];

  const sel = document.getElementById('sel-tipo-doc');
  if (sel && datos.tipoDoc) { sel.value = datos.tipoDoc; cambiarTipoDoc(datos.tipoDoc); }
  // Cotizaciones guardadas antes de que existiera el selector no traen
  // tipoDoc: hay que limpiar igual el modo conduce de la pestaña anterior.
  else aplicarModoDoc(sel?.value);

  const fecha = document.getElementById('doc-fecha');
  if (fecha) fecha.value = datos.fecha || hoy();
  pintarFechasImpresas();

  // Restaurar items
  cot.items    = datos.items ? JSON.parse(JSON.stringify(datos.items)) : [];
  contadorFilas = cot.items.reduce((m, f) => Math.max(m, f.id), 0);
  renderFilas();

  // Restaurar tasa
  if (typeof TasaCambio !== 'undefined') {
    TasaCambio.setOficial(datos.tasaOficial || window._DEFAULTS?.tasaOficial || 60.65);
    TasaCambio.setFija(datos.tasaFija ?? null);
  }

  // Restaurar visibilidad de elementos en PDF/exportación
  // (formato antiguo: sólo existía "ocultarTasa")
  aplicarOpcionesVis(datos.ocultar || { tasa: !!datos.ocultarTasa });
  aplicarEtiquetaIdCliente(datos.idCliente || window.EMPRESA?.defectos?.idCliente || 'RNC');
  aplicarHoja(datos.hoja || HOJA_DEFECTO, datos.orientacion || 'portrait');
  aplicarEscalaImpresion(datos.escala || 'compacto');

  // La moneda va al final: repinta filas y totales ya con la tasa puesta
  aplicarMoneda(datos.moneda === 'USD' ? 'USD' : 'DOP');

  calcularTotales();
}

// Inicializa una cotización en blanco (nueva pestaña)
// numero: si ya fue generado por nuevaTab(), úsalo directamente para no incrementar el contador dos veces
function iniciarEstadoVacio(numero = null) {
  filasSeleccionadas.clear();
  limpiarArrastreFilas();
  const d = window._DEFAULTS || {};
  const num = numero || _generarNumero();

  setCE('doc-numero', num);
  setCE('doc-ref',    '');
  setCE('doc-cliente','');
  setCE('doc-cli-tel','');
  setCE('doc-cli-rnc','');
  setCE('doc-ncf',    '');
  cambiarEtiquetaNcf('NCF', false);
  setCE('doc-metodo', '');
  setCE('doc-notas',  '');
  setCE('doc-cli-dir',     '');
  setCE('doc-cod-cliente', '');
  setCE('doc-contenedor',  '');
  setCE('doc-puerto',      window.EMPRESA?.defectos?.puerto || '');
  cot.abono = 0;
  cot.abonos = [];
  setCE('doc-vendedor',     window.EMPRESA?.defectos?.vendedor    || '');
  setCE('doc-valido-hasta', window.EMPRESA?.defectos?.validoHasta || '');
  const vencNuevo = document.getElementById('doc-vencimiento');
  if (vencNuevo) vencNuevo.value = '';

  // Cada empresa puede arrancar en otro tipo de documento
  // (Herrera factura, las demás cotizan)
  const tipoIni = window.EMPRESA?.defectos?.tipoDoc || 'COTIZACIÓN';
  const sel = document.getElementById('sel-tipo-doc');
  if (sel) { sel.value = tipoIni; cambiarTipoDoc(tipoIni); }

  document.getElementById('doc-fecha').value = hoy();
  pintarFechasImpresas();

  cot.items = [];
  contadorFilas = 0;
  agregarFila();

  if (typeof TasaCambio !== 'undefined') {
    TasaCambio.setOficial(d.tasaOficial || 60.65);
    TasaCambio.setFija(null);
  }

  aplicarOpcionesVis({});
  aplicarEtiquetaIdCliente(window.EMPRESA?.defectos?.idCliente || 'RNC');
  aplicarHoja(HOJA_DEFECTO, 'portrait');
  aplicarEscalaImpresion('compacto');
  aplicarMoneda('DOP');

  calcularTotales();
  TabManager.actualizarNumero(num);
}

// =============================================
//  GUARDAR / CARGAR
// =============================================

// Guardado manual (con toast de confirmación)
async function guardarManual() {
  const tab = TabManager.tabs.find(t => t.id === TabManager.activeId);
  if (!tab || tab.tipo === 'biblioteca') return;

  try {
    const estado = capturarEstado();
    const meta   = _metaDatos(estado);

    if (tab.dbId) {
      await CotDB.actualizar(tab.dbId, { ...meta, datos: estado });
    } else {
      const id = await CotDB.guardar({ ...meta, datos: estado, estado: 'activa' });
      tab.dbId = id;
    }

    tab.sinGuardar = false;
    TabManager.renderTabs();
    Borrador.limpiar();
    Sesion.guardar(TabManager.tabs, TabManager.activeId);
    mostrarToast('✓ Guardado');
  } catch (err) {
    console.error('[Guardar]', err);
    mostrarToast('✗ Error al guardar', true);
  }
}

// Cargar desde la biblioteca
async function cargarCotizacion(id) {
  try {
    const reg = await CotDB.obtener(id);
    if (!reg) { alert('Cotización no encontrada.'); return; }

    // Si ya está abierta, activar esa pestaña
    const existente = TabManager.tabs.find(t => t.dbId === id);
    if (existente) { await TabManager.activar(existente.id); return; }

    await TabManager.nuevaTab(reg.datos, id);
  } catch (err) {
    console.error('[Cargar]', err);
    alert('Error al cargar la cotización.');
  }
}

// Archivar desde la biblioteca
async function archivarCotizacion(id) {
  try {
    const reg = await CotDB.obtener(id);
    if (!reg) return;
    const accion = reg.estado === 'activa' ? 'archivar' : 'restaurar';
    if (!confirm(`¿Deseas ${accion} esta cotización?`)) return;
    if (reg.estado === 'activa') {
      await CotDB.archivar(id);
    } else {
      await CotDB.restaurar(id);
    }
    await renderBiblioteca();
  } catch (err) { console.error('[Archivar]', err); }
}

// Eliminar desde la biblioteca
async function eliminarCotizacionDB(id) {
  if (!confirm('¿Eliminar esta cotización? Esta acción no se puede deshacer.')) return;
  try {
    await CotDB.eliminar(id);
    // Si está abierta en una pestaña, cerrarla
    const tab = TabManager.tabs.find(t => t.dbId === id);
    if (tab) {
      TabManager.tabs = TabManager.tabs.filter(t => t.id !== tab.id);
      if (TabManager.activeId === tab.id) {
        await TabManager._activarTab('biblioteca', null);
      }
      TabManager.renderTabs();
    }
    await renderBiblioteca();
  } catch (err) { console.error('[Eliminar]', err); }
}

// =============================================
//  BIBLIOTECA
// =============================================
async function renderBiblioteca() {
  const lista   = document.getElementById('bib-lista');
  const busqueda = document.getElementById('bib-buscar-inp')?.value || '';

  lista.innerHTML = '<p class="bib-cargando">Cargando...</p>';

  try {
    let items = busqueda.trim()
      ? await CotDB.buscar(busqueda)
      : await CotDB.listar();

    // Ordenar: más recientes primero
    items.sort((a, b) => new Date(b.fechaModif || 0) - new Date(a.fechaModif || 0));

    const activas = items.filter(i => i.estado === 'activa').length;
    setText('bib-contador', `${activas} guardada${activas !== 1 ? 's' : ''}`);

    if (!items.length) {
      lista.innerHTML = `<p class="bib-vacia">
        ${busqueda ? 'No se encontraron resultados.' : 'No hay cotizaciones guardadas aún.<br>Presiona <strong>+ Nueva Cotización</strong> para comenzar.'}
      </p>`;
      return;
    }

    lista.innerHTML = '';
    items.forEach(item => lista.appendChild(_crearItemBib(item)));

  } catch (err) {
    lista.innerHTML = '<p class="bib-error">Error al cargar la biblioteca.</p>';
    console.error(err);
  }
}

function _crearItemBib(item) {
  const div = document.createElement('div');
  div.className = 'bib-item' + (item.estado === 'archivada' ? ' bib-item-archivada' : '');

  const esActiva  = item.estado === 'activa';
  const fechaStr  = _formatFecha(item.fechaModif || item.fechaCreacion);
  const totalStr  = item.totalDOP ? `RD$ ${formatNum(item.totalDOP)}` : '';
  const abierta   = TabManager.tabs.find(t => t.dbId === item.id);

  div.innerHTML = `
    <div class="bi-badge ${esActiva ? 'bi-badge-activa' : 'bi-badge-archivada'}">
      ${esActiva ? '● Activa' : '◉ Archivada'}
    </div>
    <div class="bi-info">
      <div class="bi-numero">${escHTML(item.numero || 'Sin número')}${abierta ? ' <span style="font-size:10px;color:#0052A5">(abierta)</span>' : ''}</div>
      <div class="bi-cliente">${escHTML(item.cliente || 'Sin cliente')}</div>
      <div class="bi-meta">
        <span>&#x1F4CB; ${item.cantItems || 0} servicio${item.cantItems !== 1 ? 's' : ''}</span>
        ${totalStr ? `<span>${totalStr}</span>` : ''}
        <span>&#x1F551; ${fechaStr}</span>
      </div>
    </div>
    <div class="bi-acciones">
      <button class="bi-btn bi-btn-cargar"
              onclick="cargarCotizacion(${item.id})">&#x2191; Cargar</button>
      <button class="bi-btn bi-btn-duplicar"
              onclick="duplicarCotizacion(${item.id})">Duplicar</button>
      <button class="bi-btn bi-btn-pdf"
              onclick="exportarPDFGuardada(${item.id})">&#x2193; PDF</button>
      <button class="bi-btn ${esActiva ? 'bi-btn-archivar' : 'bi-btn-restaurar'}"
              onclick="archivarCotizacion(${item.id})">
        ${esActiva ? 'Archivar' : 'Restaurar'}
      </button>
      <button class="bi-btn bi-btn-eliminar"
              onclick="eliminarCotizacionDB(${item.id})">Eliminar</button>
    </div>`;

  return div;
}

// Exportar PDF de una cotización guardada (cargándola primero)
async function exportarPDFGuardada(id) {
  await cargarCotizacion(id);
  // Pequeño delay para que el DOM se pinte
  setTimeout(exportarPDF, 300);
}

// ─── Duplicar cotización ──────────────────────
async function duplicarCotizacion(id) {
  try {
    const reg = await CotDB.obtener(id);
    if (!reg) return;
    const nuevoNumero = _generarNumero();
    const estado = { ...reg.datos, numero: nuevoNumero };
    await TabManager.nuevaTab(estado, null);   // null = nuevo registro, aún sin guardar
  } catch (err) { console.error('[Duplicar]', err); }
}

// ─── Exportar respaldo JSON ───────────────────
async function exportarRespaldoJSON() {
  try {
    const todas = await CotDB.listar();
    const payload = {
      version:      1,
      timestamp:    new Date().toISOString(),
      empresa:      window.EMPRESA?.empresa?.nombre || 'Juanytours',
      cotizaciones: todas
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `juanytours-respaldo-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    mostrarToast(`✓ Respaldo de ${todas.length} cotizaciones descargado`);
  } catch (err) {
    console.error('[Exportar respaldo]', err);
    mostrarToast('✗ Error al exportar', true);
  }
}

// ─── Importar respaldo JSON ───────────────────
function importarRespaldoJSON() {
  const inp    = document.createElement('input');
  inp.type     = 'file';
  inp.accept   = '.json';
  inp.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const texto = await file.text();
      const datos = JSON.parse(texto);
      if (!datos.cotizaciones || !Array.isArray(datos.cotizaciones)) {
        alert('El archivo no es un respaldo válido de Juanytours.');
        return;
      }
      let importadas = 0;
      for (const cot of datos.cotizaciones) {
        const { id, ...sinId } = cot;    // descartar el id original, IndexedDB asigna uno nuevo
        await CotDB.guardar(sinId);
        importadas++;
      }
      await _sincronizarContador();      // actualizar contador de numeración
      await renderBiblioteca();
      mostrarToast(`✓ ${importadas} cotizaciones importadas`);
    } catch (err) {
      console.error('[Importar respaldo]', err);
      alert('Error al leer el archivo: ' + err.message);
    }
  };
  inp.click();
}

// =============================================
//  FILAS DE SERVICIOS
// =============================================

function agregarFila() {
  contadorFilas++;
  // El tipo por defecto lo decide la empresa: en Herrera todo lleva ITEBIS
  const tipoDef = window.EMPRESA?.defectos?.tipoItem === 'gravado' ? 'gravado' : 'exento';
  cot.items.push({ id: contadorFilas, type: 'item', desc: '', cantidad: 1, monto: 0, formula: '', tipo: tipoDef });
  renderFilas();
  TabManager.marcarSinGuardar();
}

function agregarAbono() {
  if (Perfiles.plantilla() !== 'clasica') return;
  if (monedaActiva() === 'USD') aplicarMoneda('DOP');
  cot.abonos.push({ fecha: hoy(), monto: 0, referencia: '' });
  calcularTotales();
  TabManager.marcarSinGuardar();
  const seccion = document.getElementById('juany-abonos');
  seccion?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const campos = seccion?.querySelectorAll('input[type="number"]');
  if (campos?.length) campos[campos.length - 1].focus({ preventScroll: true });
}

function agregarNota() {
  contadorFilas++;
  cot.items.push({ id: contadorFilas, type: 'nota', texto: '' });
  renderFilas();
  TabManager.marcarSinGuardar();
}

function eliminarFila(id) {
  const esItem     = cot.items.find(f => f.id === id)?.type === 'item';
  const totalItems = cot.items.filter(f => f.type === 'item').length;
  if (esItem && totalItems <= 1) return;
  cot.items = cot.items.filter(f => f.id !== id);
  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
}

function moverFila(id, dir) {
  _syncItemsDesdeDOM();
  const idx = cot.items.findIndex(f => f.id === id);
  if (idx === -1) return;
  const nuevoIdx = idx + dir;
  if (nuevoIdx < 0 || nuevoIdx >= cot.items.length) return;
  [cot.items[idx], cot.items[nuevoIdx]] = [cot.items[nuevoIdx], cot.items[idx]];
  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
}

function seleccionarFila(id, seleccionada) {
  if (seleccionada) filasSeleccionadas.add(id);
  else filasSeleccionadas.delete(id);
  pintarSeleccionFilas();
}

function pintarSeleccionFilas() {
  document.querySelectorAll('#tabla-body tr[data-id]').forEach(tr => {
    const seleccionada = filasSeleccionadas.has(Number(tr.dataset.id));
    tr.classList.toggle('fila-seleccionada', seleccionada);
    const casilla = tr.querySelector('.seleccionar-fila');
    if (casilla) casilla.checked = seleccionada;
  });
}

function limpiarArrastreFilas() {
  arrastreFilas = null;
  document.querySelectorAll('#tabla-body .soltar-antes, #tabla-body .soltar-despues')
    .forEach(tr => tr.classList.remove('soltar-antes', 'soltar-despues'));
}

function reordenarFilas(ids, destino, despues) {
  if (ids.has(destino)) return;
  _syncItemsDesdeDOM();
  const movidas = cot.items.filter(f => ids.has(f.id));
  const restantes = cot.items.filter(f => !ids.has(f.id));
  const indice = restantes.findIndex(f => f.id === destino);
  if (!movidas.length || indice < 0) return;
  restantes.splice(indice + (despues ? 1 : 0), 0, ...movidas);
  cot.items = restantes;
  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
}

function engancharArrastreFila(tr, id) {
  const asa = tr.querySelector('.arrastrar-fila');
  asa.addEventListener('dragstart', ev => {
    _syncItemsDesdeDOM();
    if (!filasSeleccionadas.has(id)) {
      filasSeleccionadas.clear();
      filasSeleccionadas.add(id);
    }
    pintarSeleccionFilas();
    arrastreFilas = new Set(filasSeleccionadas);
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', `${arrastreFilas.size} fila(s)`);
  });
  asa.addEventListener('dragend', limpiarArrastreFilas);
  tr.addEventListener('dragover', ev => {
    if (!arrastreFilas) return;
    ev.preventDefault();
    document.querySelectorAll('#tabla-body .soltar-antes, #tabla-body .soltar-despues')
      .forEach(f => f.classList.remove('soltar-antes', 'soltar-despues'));
    if (arrastreFilas.has(id)) { ev.dataTransfer.dropEffect = 'none'; return; }
    ev.dataTransfer.dropEffect = 'move';
    const rect = tr.getBoundingClientRect();
    tr.classList.add(ev.clientY < rect.top + rect.height / 2 ? 'soltar-antes' : 'soltar-despues');
  });
  tr.addEventListener('dragleave', ev => {
    if (!tr.contains(ev.relatedTarget)) tr.classList.remove('soltar-antes', 'soltar-despues');
  });
  tr.addEventListener('drop', ev => {
    if (!arrastreFilas) return;
    ev.preventDefault();
    const ids = arrastreFilas;
    const rect = tr.getBoundingClientRect();
    const despues = ev.clientY >= rect.top + rect.height / 2;
    limpiarArrastreFilas();
    reordenarFilas(ids, id, despues);
  });
}

function renderFilas() {
  for (const id of filasSeleccionadas) {
    if (!cot.items.some(f => f.id === id)) filasSeleccionadas.delete(id);
  }
  const tbody = document.getElementById('tabla-body');
  tbody.innerHTML = '';
  let numItem = 0;

  // Qué columnas tiene la tabla depende de la plantilla de la empresa
  const laps = Perfiles.plantilla() === 'laps';
  const hcl  = Perfiles.plantilla() === 'hcl';
  const numerar = laps && !leerOpcionesVis().numerar;
  const columnas = Plantilla.columnasTabla(Perfiles.plantilla(), numerar).length;
  const encabezadoNum = document.getElementById('laps-numero-item');
  if (encabezadoNum) encabezadoNum.hidden = !numerar;
  // Los importes sólo se editan en pesos: en dólares son la conversión
  const editable = monedaActiva() !== 'USD';

  cot.items.forEach((fila, idx) => {
    const tr      = document.createElement('tr');
    tr.dataset.id = fila.id;
    if (fila.type === 'item' && fila.visible === false) tr.classList.add('fila-oculta');
    const isFirst = idx === 0;
    const isLast  = idx === cot.items.length - 1;
    const celdaSeleccion = `
      <td class="td-seleccion no-print">
        <input type="checkbox" class="seleccionar-fila" aria-label="Seleccionar fila ${idx + 1}"
               title="Selecciona una o varias filas para arrastrarlas juntas"
               onchange="seleccionarFila(${fila.id}, this.checked)" />
      </td>`;
    const btnOrden = `
        <span class="arrastrar-fila" draggable="true" title="Arrastra para mover las filas seleccionadas" aria-hidden="true">⠿</span>
      <button class="btn-mover" onclick="moverFila(${fila.id},-1)" ${isFirst ? 'disabled' : ''} title="Subir">&#8593;</button>
      <button class="btn-mover" onclick="moverFila(${fila.id}, 1)" ${isLast  ? 'disabled' : ''} title="Bajar">&#8595;</button>`;


    if (fila.type === 'nota') {
      tr.className = 'tr-nota';
      tr.innerHTML = `
        ${celdaSeleccion}
        <td class="td-nota" colspan="${columnas}" contenteditable="true"
            data-field="texto"
            data-placeholder="Escribe aquí la nota o aclaración..."
        >${escHTML(fila.texto)}</td>
        <td class="td-tipo no-print"></td>
        <td class="td-del  no-print">
          ${btnOrden}
          <button class="btn-eliminar" onclick="eliminarFila(${fila.id})">&#215;</button>
        </td>`;
      const cel = tr.querySelector('[contenteditable]');
      cel.addEventListener('blur',  () => { fila.texto = cel.innerText.trim(); TabManager.marcarSinGuardar(); });

    } else {
      numItem++;
      const celdaNum    = laps && !numerar ? '' : `<td class="td-num">${numItem}</td>`;
      const celdaUnidad = laps
        ? `<td class="td-unidad" contenteditable="true" data-field="unidad"
               data-placeholder="UNIDAD">${escHTML(fila.unidad || 'UNIDAD')}</td>`
        : hcl
        ? `<td class="td-llegada" contenteditable="true" data-field="unidad"
               data-placeholder="&nbsp;">${escHTML(fila.unidad || '')}</td>`
        : '';
      // HCL factura por precio, sin columna de cantidad (queda en 1)
      const celdaCant   = hcl ? '' : `<td class="td-cantidad" contenteditable="true" data-field="cantidad"
            data-placeholder="1">${fila.cantidad}</td>`;
      const celdaLinea  = hcl
        ? ''
        : `<td class="td-linea" data-field="linea">${formatNum(montoMostrado(fila.monto) * (fila.cantidad || 1))}</td>`;
      // Importe: si se escribió como fórmula se muestra el resultado y la
      // fórmula queda guardada. Una fórmula rota se muestra tal cual, para
      // que el error salte a la vista en lugar de imprimir un 0.00 mudo.
      // En la vista en dólares se muestra la conversión y la celda no se
      // edita: el precio se escribe en pesos (ver aplicarMoneda).
      const evalF  = fila.formula ? Formula.evaluar(fila.formula) : null;
      const claseF = !evalF ? '' : (evalF.ok ? ' con-formula' : ' formula-error');
      const textoF = (evalF && !evalF.ok) ? escHTML(fila.formula)
                                          : formatNum(montoMostrado(fila.monto));
      tr.innerHTML = `
        ${celdaSeleccion}
        ${celdaNum}
        <td class="td-det" contenteditable="true" data-field="desc"
            data-placeholder="Descripción del servicio&#10;(puede ser multilínea)"
        >${escHTML(fila.desc)}</td>
        ${celdaUnidad}
        ${celdaCant}
        <td class="td-monto${claseF}" contenteditable="${editable}" data-field="monto"
            ${editable ? '' : 'title="En dólares el importe se calcula con la tasa: edítalo en pesos"'}
            data-placeholder="0.00"${editable ? Formula.attrsCelda(fila) : ''}>${textoF}</td>
        ${celdaLinea}
        <td class="td-tipo no-print">
          <select class="sel-tipo-item" onchange="cambiarTipo(${fila.id}, this.value)">
            <option value="exento"  ${fila.tipo==='exento'  ? 'selected' : ''}>Exento</option>
            <option value="gravado" ${fila.tipo==='gravado' ? 'selected' : ''}>Gravado</option>
          </select>
        </td>
        <td class="td-del no-print">
          ${btnOrden}
          <button class="btn-eliminar" onclick="eliminarFila(${fila.id})">&#215;</button>
        </td>`;

      tr.querySelectorAll('[contenteditable]').forEach(cel => {
        // El importe lo maneja Formula: acepta fórmulas, no sólo números
        if (cel.dataset.field === 'monto') {
          if (!editable) return;          // en dólares es un valor calculado
          Formula.engancharCelda(cel, {
            alCambiar: (valor, formula) => {
              fila.monto   = valor;
              fila.formula = formula;
              calcularTotales();
            },
            alGuardar: () => TabManager.marcarSinGuardar()
          });
          return;
        }
        cel.addEventListener('blur',  () => { actualizarFila(fila.id, cel.dataset.field, cel.innerText.trim()); TabManager.marcarSinGuardar(); });
        cel.addEventListener('input', () => { if (cel.dataset.field === 'cantidad') calcularTotales(); });
      });
    }

    tbody.appendChild(tr);
    engancharArrastreFila(tr, fila.id);
  });

  pintarSeleccionFilas();

  actualizarAvisoFormulas();

  // Filas vacías decorativas
  const total = cot.items.filter(f => f.type === 'item').length;
  for (let x = total; x < 3; x++) {
    const tr2 = document.createElement('tr');
    tr2.className = 'tr-vacio';
    tr2.innerHTML = '<td class="td-seleccion no-print"></td>'
                  + Plantilla.celdasVacias(Perfiles.plantilla(), numerar);
    tbody.appendChild(tr2);
  }
}

function redondearImportes() {
  if (monedaActiva() === 'USD') {
    mostrarToast('Cambia a pesos para redondear los precios base.', true);
    return;
  }
  _syncItemsDesdeDOM();
  const items = cot.items.filter(f => f.type === 'item');
  if (!items.length) {
    mostrarToast('Agrega un servicio para redondear su precio.', true);
    return;
  }
  if (items.some(f => !Number.isFinite(f.monto) || (f.formula && !Formula.evaluar(f.formula).ok))) {
    mostrarToast('Corrige las fórmulas inválidas antes de redondear.', true);
    return;
  }
  items.forEach(f => {
    f.monto = Math.round(f.monto);
    f.formula = '';
  });
  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
  mostrarToast('Precios redondeados al entero más cercano.');
}

function actualizarFila(id, campo, valor) {
  const fila = cot.items.find(f => f.id === id);
  if (!fila) return;
  if (campo === 'cantidad') fila.cantidad = parseFloat(valor) || 1;
  else if (campo === 'monto') {
    // Puede venir una fórmula ("1500+10%"); se guarda el texto y el resultado
    const r = Formula.evaluar(valor);
    fila.monto   = r.ok ? r.valor : 0;
    fila.formula = (r.esFormula || !r.ok) ? String(valor).trim() : '';
  }
  else if (campo === 'desc')   fila.desc   = valor;
  else if (campo === 'unidad') fila.unidad = valor;
  calcularTotales();
}

function cambiarTipo(id, tipo) {
  const fila = cot.items.find(f => f.id === id);
  if (fila) { fila.tipo = tipo; calcularTotales(); }
}

// =============================================
//  AJUSTE DE IMPORTES POR RANGO DE FILAS
//
//  Aplica un mismo ajuste (+10%, *1.18, +250…) a los importes de las
//  filas elegidas y los deja como fórmula editable, para que después
//  se pueda ver de dónde salió el precio:
//
//    1500      con "+10%"   →  1500+10%         = 1,650.00
//    1500+200  con "*1.18"  →  (1500+200)*1.18  = 2,006.00
//
//  El importe viejo se envuelve en paréntesis cuando ya era una
//  fórmula: así el ajuste se aplica al total de la celda y no se
//  cuela entre sus operadores.
// =============================================

// Ítems (las notas no cuentan) con el número de fila que se ve en la tabla
function _itemsConNumero() {
  let n = 0;
  return cot.items
    .filter(f => f.type === 'item')
    .map(f => ({ fila: f, num: ++n }));
}

// Sin signo delante se entiende que el ajuste suma: "250" → "+250"
function _normalizarAjuste(txt) {
  const s = String(txt || '').replace(/\s+/g, '');
  if (!s) return '';
  return /^[+\-*/x×÷]/i.test(s) ? s : '+' + s;
}

function _formulaAjustada(fila, ajuste) {
  const viejo = fila.formula || String(fila.monto || 0);
  const base  = Formula.esFormula(viejo) ? '(' + viejo + ')' : viejo;
  return base + ajuste;
}

// Lee el estado del modal: { ajuste, desde, hasta, items, enRango, error }
function _leerAjuste() {
  const items  = _itemsConNumero();
  const ajuste = _normalizarAjuste(document.getElementById('inp-ajuste')?.value);
  let desde = parseInt(document.getElementById('sel-ajuste-desde')?.value, 10) || 1;
  let hasta = parseInt(document.getElementById('sel-ajuste-hasta')?.value, 10) || items.length;
  if (hasta < desde) [desde, hasta] = [hasta, desde];   // rango al revés: se endereza

  let error = '';
  if (!items.length)    error = 'Esta cotización no tiene servicios.';
  else if (!ajuste)     error = '';                     // aún no escribió nada
  else {
    const prueba = Formula.evaluar('1000' + ajuste);
    if (!prueba.ok) error = 'Ajuste inválido: ' + prueba.error;
  }

  return {
    ajuste, desde, hasta, items, error,
    enRango: items.filter(it => it.num >= desde && it.num <= hasta)
  };
}

// Snapshot del último ajuste para poder deshacerlo
let _ultimoAjuste = null;
// Lo último que se escribió en el modal, para no volver a teclearlo
// al reabrirlo (p. ej. aplicar el mismo % a otro grupo de filas)
let _ajusteMemoria = { ajuste: '', desde: null, hasta: null };

function abrirModalAjuste() {
  const modal = document.getElementById('modal-ajuste');
  if (!modal) return;
  _syncItemsDesdeDOM();                 // recoge lo que se esté editando
  _llenarSelectsAjuste();
  modal.classList.add('visible');
  const inp = document.getElementById('inp-ajuste');
  if (inp) {
    inp.oninput = previsualizarAjuste;
    inp.value   = _ajusteMemoria.ajuste || '';
    inp.focus();
    inp.select();
  }
  previsualizarAjuste();
}

function cerrarModalAjuste() {
  document.getElementById('modal-ajuste')?.classList.remove('visible');
}

function ponerAjuste(txt) {
  const inp = document.getElementById('inp-ajuste');
  if (!inp) return;
  inp.value = txt;
  inp.focus();
  previsualizarAjuste();
}

function _llenarSelectsAjuste() {
  const selDesde = document.getElementById('sel-ajuste-desde');
  const selHasta = document.getElementById('sel-ajuste-hasta');
  if (!selDesde || !selHasta) return;

  const items = _itemsConNumero();
  const opts  = items.map(it => {
    const d = (it.fila.desc || '').replace(/\s+/g, ' ').trim();
    const t = d ? (d.length > 34 ? d.slice(0, 34) + '…' : d) : '(sin descripción)';
    const o = it.fila.visible === false ? ' · oculta' : '';
    return `<option value="${it.num}">${it.num}. ${escHTML(t)}${o}</option>`;
  }).join('');

  selDesde.innerHTML = opts;
  selHasta.innerHTML = opts;
  if (!items.length) return;

  // Se recupera el rango de la vez anterior si las filas siguen
  // existiendo; si no, todo el documento.
  const enRango = n => Number.isInteger(n) && n >= 1 && n <= items.length;
  selDesde.value = enRango(_ajusteMemoria.desde) ? _ajusteMemoria.desde : 1;
  selHasta.value = enRango(_ajusteMemoria.hasta) ? _ajusteMemoria.hasta : items.length;
}

function previsualizarAjuste() {
  const cont   = document.getElementById('aj-preview');
  const conteo = document.getElementById('aj-conteo');
  const btnOk  = document.getElementById('btn-aplicar-ajuste');
  const btnUnd = document.getElementById('btn-deshacer-ajuste');
  if (!cont) return;

  if (btnUnd) {
    const hay = _ultimoAjuste && _ultimoAjuste.tab === TabManager.activeId;
    btnUnd.style.display = hay ? 'inline-block' : 'none';
    if (hay) btnUnd.textContent = '↶ Deshacer ' + _ultimoAjuste.ajuste;
  }

  const total = document.getElementById('aj-total');
  const est   = _leerAjuste();
  _ajusteMemoria = { ajuste: document.getElementById('inp-ajuste')?.value || '',
                     desde: est.desde, hasta: est.hasta };
  const aplicable = !est.error && est.ajuste && est.enRango.length > 0;
  if (btnOk) btnOk.disabled = !aplicable;
  if (conteo) conteo.textContent = aplicable
    ? (est.enRango.length === 1 ? '1 fila' : est.enRango.length + ' filas')
    : '';
  if (total) total.innerHTML = '';

  // En la vista en dólares los precios siguen escribiéndose en pesos:
  // conviene decirlo, o la vista previa parece de otra moneda.
  const avisoUSD = monedaActiva() === 'USD'
    ? '<p class="aj-nota-usd">Los ajustes y la vista previa están en <strong>pesos dominicanos (RD$)</strong>, aunque el documento se vea en dólares. Por ejemplo, <strong>+250 suma RD$250</strong> a cada importe.</p>'
    : '';

  if (est.error)   { cont.innerHTML = avisoUSD + `<p class="aj-error">${escHTML(est.error)}</p>`; return; }
  if (!est.ajuste) { cont.innerHTML = avisoUSD + '<p class="aj-vacio">Escribe un ajuste para ver el resultado.</p>'; return; }
  if (!est.enRango.length) { cont.innerHTML = avisoUSD + '<p class="aj-vacio">El rango elegido no incluye ninguna fila.</p>'; return; }

  let viejoTot = 0, nuevoTot = 0;
  const filas = est.enRango.map(it => {
    const cant   = it.fila.cantidad || 1;
    const viejo  = it.fila.monto || 0;
    const nueva  = _formulaAjustada(it.fila, est.ajuste);
    const r      = Formula.evaluar(nueva);
    const nuevo  = r.ok ? r.valor : viejo;
    viejoTot += viejo * cant;
    nuevoTot += nuevo * cant;
    const d = (it.fila.desc || '').replace(/\s+/g, ' ').trim();
    const t = d ? (d.length > 26 ? d.slice(0, 26) + '…' : d) : '(sin descripción)';
    // Marca las que ya traían fórmula: el ajuste se aplica sobre el
    // total de la celda, envolviéndola en paréntesis.
    const marca = it.fila.formula
      ? ` <span class="aj-t-fx" title="Ya tiene fórmula: ${escHTML(it.fila.formula)} → quedará ${escHTML(nueva)}">&fnof;</span>`
      : '';
    return `<tr${it.fila.visible === false ? ' class="aj-t-oculta"' : ''}>
      <td class="aj-t-num">${it.num}</td>
      <td class="aj-t-desc" title="${escHTML(d)}">${escHTML(t)}${marca}</td>
      <td class="aj-t-viejo">${formatNum(viejo)}</td>
      <td class="aj-t-flecha">&#8594;</td>
      <td class="aj-t-nuevo">${formatNum(nuevo)}</td>
    </tr>`;
  }).join('');

  cont.innerHTML = avisoUSD + `<table class="aj-tabla">${filas}</table>`;
  if (total) total.innerHTML =
    `<span>Suma de las filas afectadas (importe &#215; cantidad)</span>
     <span class="aj-total-val">${formatNum(viejoTot)} &#8594; <strong>${formatNum(nuevoTot)}</strong></span>`;
}

function aplicarAjuste() {
  const est = _leerAjuste();
  if (est.error)   { mostrarToast(est.error, true); return; }
  if (!est.ajuste) { mostrarToast('Escribe un ajuste, por ejemplo +10%', true); return; }
  if (!est.enRango.length) return;

  const previo = [];
  let n = 0;
  est.enRango.forEach(it => {
    const nueva = _formulaAjustada(it.fila, est.ajuste);
    const r     = Formula.evaluar(nueva);
    if (!r.ok) return;
    previo.push({ id: it.fila.id, monto: it.fila.monto, formula: it.fila.formula || '' });
    it.fila.formula = nueva;
    it.fila.monto   = r.valor;
    n++;
  });
  if (!n) { mostrarToast('No se pudo aplicar el ajuste', true); return; }

  _ultimoAjuste = { tab: TabManager.activeId, ajuste: est.ajuste, previo: previo };

  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
  cerrarModalAjuste();
  mostrarToast(`Ajuste ${est.ajuste} aplicado a ${n === 1 ? '1 fila' : n + ' filas'}`);
}

// Devuelve los importes al valor que tenían antes del último ajuste
function deshacerAjuste() {
  if (!_ultimoAjuste || _ultimoAjuste.tab !== TabManager.activeId) return;
  let n = 0;
  _ultimoAjuste.previo.forEach(p => {
    const fila = cot.items.find(f => f.id === p.id);
    if (!fila) return;
    fila.monto   = p.monto;
    fila.formula = p.formula;
    n++;
  });
  const ajuste = _ultimoAjuste.ajuste;
  _ultimoAjuste = null;
  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
  cerrarModalAjuste();
  // Si se deshizo desde el listado de fórmulas, se refresca en sitio
  if (document.getElementById('modal-formulas')?.classList.contains('visible')) {
    renderModalFormulas();
  }
  mostrarToast(`Deshecho (${ajuste}) en ${n === 1 ? '1 fila' : n + ' filas'}`);
}

// Sincroniza cot.items desde el DOM (antes de serializar)
function _syncItemsDesdeDOM() {
  const tbody = document.getElementById('tabla-body');
  cot.items.forEach(fila => {
    const tr = tbody.querySelector(`tr[data-id="${fila.id}"]`);
    if (!tr) return;
    if (fila.type === 'nota') {
      const cel = tr.querySelector('[data-field="texto"]');
      if (cel) fila.texto = cel.innerText;
    } else {
      const d = tr.querySelector('[data-field="desc"]');
      const c = tr.querySelector('[data-field="cantidad"]');
      const m = tr.querySelector('[data-field="monto"]');
      const u = tr.querySelector('[data-field="unidad"]');
      if (d) fila.desc     = d.innerText;
      if (c) fila.cantidad = parseFloat(c.innerText) || 1;
      if (u) fila.unidad   = u.innerText.trim();
      // El importe se lee del DOM sólo en la vista en pesos: en la de
      // dólares la celda muestra la conversión (y es de sólo lectura),
      // así que leerla machacaría el precio base con el convertido.
      if (m && monedaActiva() !== 'USD') {
        // La celda muestra el resultado; la fórmula vive en data-formula
        const dm = Formula.datosCelda(m);
        fila.monto   = dm.monto;
        fila.formula = dm.formula;
      }
    }
  });
}

// =============================================
//  CÁLCULO DE TOTALES
// =============================================
window.calcularTotales = calcularTotales;
function calcularTotales() {
  const tasa    = parseMonto(document.getElementById('doc-tasa')?.innerText || '60.65') || 60.65;
  const itbsPct = parseFloat(document.getElementById('doc-itbis-pct')?.textContent)    || 18;
  const tbody   = document.getElementById('tabla-body');

  // En la vista en dólares los importes son de sólo lectura, así que
  // se calculan desde cot.items con el importe YA redondeado a dos
  // decimales: lo que se suma es exactamente lo que se imprime.
  const enUSD = monedaActiva() === 'USD';

  let excento = 0, gravado = 0;         // en la moneda mostrada
  let excentoDOP = 0, gravadoDOP = 0;   // siempre en pesos

  cot.items.forEach(fila => {
    if (fila.type === 'nota') return;
    const tr = tbody.querySelector(`tr[data-id="${fila.id}"]`);
    if (!tr) return;

    const cant     = parseFloat(tr.querySelector('[data-field="cantidad"]')?.innerText || '1') || 1;
    const montoDOP = enUSD
      ? (fila.monto || 0)                                              // el DOM muestra dólares
      : Formula.valorCelda(tr.querySelector('[data-field="monto"]'));  // lo que se esté escribiendo
    const monto    = enUSD ? montoMostrado(montoDOP) : montoDOP;

    const total    = monto * cant;
    const totalDOPFila = montoDOP * cant;
    if (fila.tipo === 'gravado') { gravado += total; gravadoDOP += totalDOPFila; }
    else                         { excento += total; excentoDOP += totalDOPFila; }

    // En dólares la celda es un valor calculado: se repinta aquí, así
    // cambiar la tasa actualiza el documento sin volver a montarlo.
    if (enUSD) {
      const celMonto = tr.querySelector('[data-field="monto"]');
      if (celMonto) celMonto.textContent = formatNum(monto);
    }

    // Columna TOTAL por línea (existe en todas menos en Herrera)
    const celLinea = tr.querySelector('[data-field="linea"]');
    if (celLinea) celLinea.textContent = formatNum(total);
  });

  const itbs     = gravado * (itbsPct / 100);
  const total    = excento + gravado + itbs;             // moneda mostrada
  const itbsDOP  = gravadoDOP * (itbsPct / 100);
  const totalDOP = excentoDOP + gravadoDOP + itbsDOP;    // siempre en pesos
  const totalUSD = enUSD ? total : (tasa > 0 ? totalDOP / tasa : 0);

  setText('tot-excento',  formatNum(excento));
  setText('tot-gravado',  formatNum(gravado));
  setText('tot-itbis',    formatNum(itbs));
  // Filas propias de LAPS: Subtotal = base imponible, Suma = subtotal + ITBIS
  setText('tot-subtotal', formatNum(gravado));
  setText('tot-suma',     formatNum(gravado + itbs));
  // LAPS tiene un único total general: sigue la moneda del documento.
  setHTML('tot-general', '<strong>' + formatNum(total) + '</strong>');

  // Plantilla Herrera: el Subtotal es la base gravada (igual que en
  // LAPS), así "ITEBIS %18" sí es el 18% de lo que tiene encima. La
  // fila de Excento sólo se enciende si hay líneas sin impuesto: con
  // todo gravado el pie sale idéntico a su factura original.
  document.querySelectorAll('.hcl-fila-excento')
    .forEach(tr => tr.classList.toggle('hcl-oculto', excento <= 0));
  // El abono se guarda en pesos y se muestra en la moneda activa
  const abonoDOP = cot.abono || 0;
  const abono    = enUSD ? montoMostrado(abonoDOP) : abonoDOP;
  setText('tot-suma-hcl', formatNum(total));
  setHTML('tot-adeudado', '<strong>' + formatNum(total - abono) + '</strong>');

  // Estas dos filas dicen su moneda en el rótulo: cada una lleva
  // siempre su propio valor, sin importar la vista activa.
  setHTML('tot-dop', '<strong>' + formatNum(totalDOP) + '</strong>');
  setHTML('tot-usd', '<strong>' + formatNum(totalUSD) + '</strong>');
  Abonos.pintar(cot.abonos, total, enUSD ? 1 / tasa : 1, enUSD ? 'USD' : 'DOP', () => TabManager.marcarSinGuardar(), { dop: totalDOP, usd: totalUSD, tasa });

  // El abono y la nota del switch también siguen a la tasa
  if (enUSD) {
    const elAbono = document.getElementById('doc-abono');
    if (elAbono) elAbono.textContent = abonoDOP ? formatNum(abono) : '';
  }
  actualizarNotaMoneda();

  actualizarAvisoFormulas();
}

// =============================================
//  DETECTOR DE IMPORTES CON FÓRMULA
//
//  El triangulito de la celda es discreto a propósito (no se
//  imprime), pero revisando una cotización hace falta saber de un
//  golpe qué importes salieron de una fórmula y si alguna quedó mal
//  escrita. El aviso de la barra se recalcula solo en cada cambio,
//  desde calcularTotales().
// =============================================

// Filas con fórmula, con el número que se ve en la tabla
function _filasConFormula() {
  const lista = [];
  let n = 0;
  cot.items.forEach(f => {
    if (f.type !== 'item') return;
    n++;
    if (!f.formula) return;
    const r = Formula.evaluar(f.formula);
    lista.push({
      num: n, id: f.id, desc: f.desc || '', cantidad: f.cantidad || 1,
      formula: f.formula, valor: r.ok ? r.valor : 0,
      ok: r.ok, error: r.error || '', oculta: f.visible === false
    });
  });
  return lista;
}

// ── Partir una fórmula en "base" + "ajuste final" ──
//  Las fórmulas que salen del ajuste en lote tienen la forma
//  BASE+AJUSTE, con la base entre paréntesis si ya era una fórmula:
//    1500+15%          → base 1500        · ajuste +15%
//    (800+1200)*1.18   → base 800+1200    · ajuste *1.18
//    ((1500)+10%)+15%  → base (1500)+10%  · ajuste +15%
//  Devuelve null si al final no se reconoce un ajuste (fórmula
//  escrita a mano como "(120+30)*2" con paréntesis al principio).
function _partirAjuste(formula) {
  const s = String(formula || '').trim();
  const OP = '[+\\-*/xX×÷]';
  let m = s.match(new RegExp('^\\((.+)\\)\\s*(' + OP + '[^()]*)$'));
  if (m) return { base: m[1].trim(), ajuste: m[2].trim() };
  m = s.match(new RegExp('^(-?\\d+(?:\\.\\d+)?)\\s*(' + OP + '[^()]*)$'));
  if (m) return { base: m[1].trim(), ajuste: m[2].trim() };
  return null;
}

// Filas con fórmula agrupadas por el ajuste que llevan al final.
// Devuelve [{ ajuste, filas: [...] }] de mayor a menor.
function _gruposDeAjuste() {
  const mapa = new Map();
  _filasConFormula().forEach(f => {
    const p = _partirAjuste(f.formula);
    if (!p) return;
    const clave = p.ajuste;
    if (!mapa.has(clave)) mapa.set(clave, []);
    mapa.get(clave).push({ ...f, base: p.base, ajuste: p.ajuste });
  });
  return [...mapa.entries()]
    .map(([ajuste, filas]) => ({ ajuste, filas }))
    .sort((a, b) => b.filas.length - a.filas.length);
}

function actualizarAvisoFormulas() {
  const chip = document.getElementById('chip-formulas');
  if (!chip) return;

  const lista = _filasConFormula();
  const malas = lista.filter(f => !f.ok).length;

  if (!lista.length) {                 // sin fórmulas, el aviso no estorba
    chip.style.display = 'none';
    return;
  }
  chip.style.display = 'inline-flex';
  chip.classList.toggle('chip-formulas-error', malas > 0);
  chip.innerHTML = malas
    ? `&fnof; ${lista.length} &middot; ${malas} con error`
    : `&fnof; ${lista.length} con f&oacute;rmula`;
  chip.title = malas
    ? `${malas} fórmula${malas > 1 ? 's' : ''} mal escrita${malas > 1 ? 's' : ''}. Clic para revisarlas.`
    : `${lista.length} importe${lista.length > 1 ? 's' : ''} calculado${lista.length > 1 ? 's' : ''} con fórmula. Clic para verlas.`;
}

function abrirModalFormulas() {
  const modal = document.getElementById('modal-formulas');
  if (!modal) return;
  _syncItemsDesdeDOM();
  renderModalFormulas();
  modal.classList.add('visible');
}

function cerrarModalFormulas() {
  document.getElementById('modal-formulas')?.classList.remove('visible');
}

function renderModalFormulas() {
  const cont = document.getElementById('fx-lista');
  const res  = document.getElementById('fx-resumen');
  if (!cont) return;

  const lista = _filasConFormula();
  const malas = lista.filter(f => !f.ok).length;

  renderLoteFormulas();
  const lote = document.getElementById('fx-lote');
  if (lote) lote.style.display = lista.length ? 'block' : 'none';

  if (res) {
    res.textContent = !lista.length
      ? 'Ningún importe usa fórmulas.'
      : `${lista.length} de ${cot.items.filter(f => f.type === 'item').length} importes salen de una fórmula`
        + (malas ? ` · ${malas} con error` : '');
    res.classList.toggle('fx-resumen-error', malas > 0);
  }

  if (!lista.length) {
    cont.innerHTML = '<p class="aj-vacio">Todos los importes están escritos como números.</p>';
    return;
  }

  cont.innerHTML = lista.map(f => {
    const d = f.desc.replace(/\s+/g, ' ').trim();
    const t = d ? (d.length > 30 ? d.slice(0, 30) + '…' : d) : '(sin descripción)';
    return `<div class="fx-fila${f.ok ? '' : ' fx-fila-error'}">
      <span class="fx-num">${f.num}</span>
      <span class="fx-desc" title="${escHTML(d)}">${escHTML(t)}${f.oculta ? ' <em>· oculta</em>' : ''}</span>
      <code class="fx-formula">${escHTML(f.formula)}</code>
      <span class="fx-valor">${f.ok ? '= ' + formatNum(f.valor) : '&#9888; ' + escHTML(f.error)}</span>
      <button class="fx-ver" onclick="irAFila(${f.id})" title="Ver esta fila en el documento">Ver</button>
    </div>`;
  }).join('');
}

// =============================================
//  EDITAR EN LOTE LAS FÓRMULAS YA APLICADAS
//
//  Si 41 filas acabaron en "+15%", cambiarlas una por una no es
//  opción. Aquí se agrupan por el ajuste final y se pueden:
//    · cambiar por otro ajuste  → (base)+10%
//    · quitar el ajuste         → vuelve la base
//    · convertir en número      → se pierde la fórmula, queda el total
// =============================================

// Selección vigente del modal: 'aj:<ajuste>' o 'todas'
function _seleccionLote() {
  const sel    = document.getElementById('fx-sel-grupo');
  const valor  = sel?.value || '';
  const grupos = _gruposDeAjuste();

  if (valor === 'todas' || !valor) {
    return { valor: valor || 'todas', ajuste: null, filas: _filasConFormula() };
  }
  const ajuste = valor.slice(3);
  const grupo  = grupos.find(g => g.ajuste === ajuste);
  return { valor, ajuste, filas: grupo ? grupo.filas : [] };
}

// Fórmula nueva al cambiar el ajuste final de una fila
function _reemplazarAjuste(base, ajuste) {
  return (Formula.esFormula(base) ? '(' + base + ')' : base) + ajuste;
}

function renderLoteFormulas() {
  const sel = document.getElementById('fx-sel-grupo');
  if (!sel) return;

  const grupos = _gruposDeAjuste();
  const total  = _filasConFormula().length;
  const previo = sel.value;

  sel.innerHTML =
    grupos.map(g => `<option value="aj:${escHTML(g.ajuste)}">${escHTML(g.ajuste)} — ${g.filas.length} fila${g.filas.length > 1 ? 's' : ''}</option>`).join('')
    + `<option value="todas">Todas las fórmulas — ${total} fila${total === 1 ? '' : 's'}</option>`;
  // Conserva la selección si el grupo sigue existiendo
  if (previo && [...sel.options].some(o => o.value === previo)) sel.value = previo;
  else if (grupos.length) sel.value = 'aj:' + grupos[0].ajuste;
  else sel.value = 'todas';

  previsualizarLote();
}

function previsualizarLote() {
  const nota  = document.getElementById('fx-lote-nota');
  const inp   = document.getElementById('fx-nuevo-ajuste');
  const bCam  = document.getElementById('fx-btn-cambiar');
  const bQui  = document.getElementById('fx-btn-quitar');
  const bNum  = document.getElementById('fx-btn-numero');
  const bUnd  = document.getElementById('fx-btn-deshacer');
  if (!nota) return;

  if (bUnd) {
    const hay = _ultimoAjuste && _ultimoAjuste.tab === TabManager.activeId;
    bUnd.style.display = hay ? 'inline-block' : 'none';
    if (hay) bUnd.textContent = '↶ Deshacer ' + _ultimoAjuste.ajuste;
  }

  const sel   = _seleccionLote();
  const nuevo = _normalizarAjuste(inp?.value);
  const valido = nuevo && Formula.evaluar('1000' + nuevo).ok;
  const conAjuste = !!sel.ajuste && sel.filas.length > 0;

  if (bCam) bCam.disabled = !(conAjuste && valido);
  if (bQui) bQui.disabled = !conAjuste;
  if (bNum) bNum.disabled = !sel.filas.length;
  if (inp)  inp.disabled  = !conAjuste;

  if (!sel.filas.length) { nota.textContent = 'No hay fórmulas que cambiar.'; nota.className = 'fx-lote-nota'; return; }

  if (nuevo && !valido) {
    nota.textContent = 'El ajuste nuevo no es válido: ' + (Formula.evaluar('1000' + nuevo).error || '');
    nota.className   = 'fx-lote-nota fx-lote-error';
    return;
  }

  // Ejemplo con la primera fila, para ver en qué queda
  const f = sel.filas[0];
  let ejemplo;
  if (conAjuste && valido) {
    const nf = _reemplazarAjuste(f.base, nuevo);
    const r  = Formula.evaluar(nf);
    ejemplo = `${f.formula} → ${nf} = ${r.ok ? formatNum(r.valor) : '?'}`;
  } else if (conAjuste) {
    const r = Formula.evaluar(f.base);
    ejemplo = `Quitar “${sel.ajuste}”: ${f.formula} → ${f.base} = ${r.ok ? formatNum(r.valor) : '?'}`;
  } else {
    ejemplo = `Convertir en número: ${f.formula} → ${formatNum(f.valor)}`;
  }
  nota.textContent = `${sel.filas.length} fila${sel.filas.length > 1 ? 's' : ''} · ej. fila ${f.num}: ${ejemplo}`;
  nota.className   = 'fx-lote-nota';
}

//  modo: 'cambiar' | 'quitar' | 'numero'
function aplicarLoteFormulas(modo) {
  const sel = _seleccionLote();
  if (!sel.filas.length) return;

  let nuevo = '';
  if (modo === 'cambiar') {
    nuevo = _normalizarAjuste(document.getElementById('fx-nuevo-ajuste')?.value);
    const prueba = Formula.evaluar('1000' + nuevo);
    if (!nuevo || !prueba.ok) { mostrarToast('Escribe un ajuste válido, por ejemplo +10%', true); return; }
  }
  if ((modo === 'cambiar' || modo === 'quitar') && !sel.ajuste) return;

  const previo = [];
  let n = 0;
  sel.filas.forEach(info => {
    const fila = cot.items.find(f => f.id === info.id);
    if (!fila) return;
    const antes = { id: fila.id, monto: fila.monto, formula: fila.formula || '' };

    if (modo === 'numero') {
      fila.formula = '';                       // el monto ya es el resultado
    } else if (modo === 'quitar') {
      const r = Formula.evaluar(info.base);
      if (!r.ok) return;
      fila.monto   = r.valor;
      fila.formula = r.esFormula ? info.base : '';
    } else {
      const nf = _reemplazarAjuste(info.base, nuevo);
      const r  = Formula.evaluar(nf);
      if (!r.ok) return;
      fila.monto   = r.valor;
      fila.formula = nf;
    }
    previo.push(antes);
    n++;
  });

  if (!n) { mostrarToast('No se pudo cambiar ninguna fila', true); return; }

  const etiqueta = modo === 'cambiar' ? `${sel.ajuste} → ${nuevo}`
                 : modo === 'quitar'  ? `quitar ${sel.ajuste}`
                 : 'fórmulas a número';
  _ultimoAjuste = { tab: TabManager.activeId, ajuste: etiqueta, previo: previo };

  renderFilas();
  calcularTotales();
  TabManager.marcarSinGuardar();
  renderModalFormulas();                       // el listado se refresca en sitio
  mostrarToast(`${n === 1 ? '1 fila' : n + ' filas'}: ${etiqueta}`);
}

// Cierra el modal, lleva la fila a la vista y la resalta un momento
function irAFila(id) {
  cerrarModalFormulas();
  const tr = document.querySelector(`#tabla-body tr[data-id="${id}"]`);
  if (!tr) return;
  tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
  tr.classList.remove('fila-resaltada');
  void tr.offsetWidth;                 // reinicia la animación
  tr.classList.add('fila-resaltada');
  setTimeout(() => tr.classList.remove('fila-resaltada'), 2200);
}

// =============================================
//  TIPO DE DOCUMENTO
// =============================================
function cambiarTipoDoc(valor) {
  setText('doc-titulo-texto',  valor);
  setText('cli-tipo-doc-texto',valor);
  aplicarModoDoc(valor);
  if (monedaActiva() === 'USD' && TIPOS_FISCALES.includes(valor)) {
    mostrarToast('Ojo: el documento está en dólares. Un comprobante fiscal se reporta en pesos.', true);
  }
}

// El conduce entrega mercancía, no cobra: no imprime importes ni
// totales ni NCF, y en su lugar lleva el pie de entregado / recibido.
// Igual que las opciones de visibilidad, en pantalla sólo se atenúa
// (ver .doc-conduce en css/estilos.css): así los importes siguen ahí
// y el mismo documento se puede volver a facturar sin reescribirlo.
function esConduce(tipoDoc) {
  return (tipoDoc || '') === 'CONDUCE';
}

// Sólo el conduce oculta el bloque de cobro: documenta una entrega.
// Las facturas conservan banco, cuentas y método de pago para poder cobrarlas.
// Esta lista también se utiliza en el HTML exportado.
const TIPOS_SIN_COBRO = ['CONDUCE'];

function aplicarModoDoc(tipoDoc) {
  const doc = document.getElementById('documento');
  if (!doc) return;
  doc.classList.toggle('doc-conduce', esConduce(tipoDoc));
  doc.classList.toggle('doc-sin-pago', TIPOS_SIN_COBRO.includes(tipoDoc || ''));
}

// El <input type="date"> se dibuja con el idioma del navegador, así que
// lo que se imprime es el texto en dd/mm/aaaa que va a su lado
// (ver campoFecha() en js/plantilla.js y .fecha-impresa en el CSS).
function pintarFechaImpresa(id) {
  const inp = document.getElementById(id);
  const txt = document.getElementById(id + '-txt');
  if (inp && txt) txt.textContent = Plantilla.fechaTxt(inp.value);
}

function pintarFechasImpresas() {
  ['doc-fecha', 'doc-vencimiento'].forEach(pintarFechaImpresa);
}

function cambiarEtiquetaNcf(valor, marcar = true) {
  const etiqueta = valor === 'Avance' ? 'Avance' : 'NCF';
  const sel = document.getElementById('sel-ncf');
  if (sel) sel.value = etiqueta;
  setText('lbl-ncf', etiqueta + ':');
  if (marcar) TabManager.marcarSinGuardar();
}

// =============================================
//  VISIBILIDAD TASA EN PDF
// =============================================
function toggleOcultarTasa() {
  const doc = document.getElementById('documento');
  if (!doc) return;
  doc.classList.toggle('sin-tasa');
  TabManager.marcarSinGuardar();
}

function actualizarToggleTasa() {
  const btn   = document.getElementById('opc-toggle-tasa');
  if (!btn) return;
  const oculta = document.getElementById('documento')?.classList.contains('sin-tasa') || false;
  btn.textContent = oculta ? 'Oculto' : 'Visible';
  btn.className   = `opc-toggle ${oculta ? 'opc-toggle-off' : 'opc-toggle-on'}`;
}

// =============================================
//  MONEDA DEL DOCUMENTO (switch encima de la hoja)
//
//  El documento tiene una sola lista de precios, en pesos. El switch
//  cambia la VISTA a dólares: cada importe se divide entre la tasa
//  activa y los rótulos pasan a US$. Se imprime y se exporta la
//  versión que este encendida.
//
//  Por eso, en dólares los importes son de sólo lectura: se escriben
//  en pesos y se convierten. Así no hay dos verdades sobre el precio.
//
//  La moneda vive en #documento (dataset.moneda) y se guarda con la
//  cotización.
// =============================================

function monedaActiva() {
  return document.getElementById('documento')?.dataset.moneda === 'USD' ? 'USD' : 'DOP';
}

// Factor para pasar de pesos (lo guardado) a lo que se muestra
function factorMoneda() {
  if (monedaActiva() !== 'USD') return 1;
  const t = typeof TasaCambio !== 'undefined' ? TasaCambio.get() : 0;
  return t > 0 ? 1 / t : 0;
}

// Importe tal como se imprime: en dólares se redondea a 2 decimales
// ANTES de sumar, para que el documento cuadre con lo que se ve.
function montoMostrado(montoPesos) {
  const f = factorMoneda();
  if (f === 1) return montoPesos || 0;
  return Math.round((montoPesos || 0) * f * 100) / 100;
}

function simboloMoneda() {
  return monedaActiva() === 'USD'
    ? 'US$'
    : (window.EMPRESA?.fiscal?.simboloMoneda || 'RD$');
}

function aplicarMoneda(m, rerender = true) {
  const usd = m === 'USD';
  const doc = document.getElementById('documento');
  if (doc) {
    doc.dataset.moneda = usd ? 'USD' : 'DOP';
    doc.classList.toggle('doc-usd', usd);
  }

  // Switch
  document.getElementById('sm-dop')?.classList.toggle('sm-activa', !usd);
  document.getElementById('sm-usd')?.classList.toggle('sm-activa',  usd);
  const lblDop = document.getElementById('sm-lbl-dop');
  if (lblDop) lblDop.textContent = window.EMPRESA?.fiscal?.simboloMoneda || 'RD$';
  actualizarNotaMoneda();

  // Rótulos de moneda dentro del documento
  document.querySelectorAll('#documento .moneda-simbolo')
    .forEach(el => { el.textContent = simboloMoneda(); });
  document.querySelectorAll('#documento .moneda-sufijo')
    .forEach(el => { el.textContent = usd ? ' (US$)' : ''; });

  // El abono se guarda en pesos: se repinta convertido y sólo se
  // edita en la vista en pesos.
  const elAbono = document.getElementById('doc-abono');
  if (elAbono) {
    elAbono.contentEditable = usd ? 'false' : 'true';
    elAbono.textContent = cot.abono ? formatNum(montoMostrado(cot.abono)) : '';
    if (usd) elAbono.title = 'En dólares el abono se calcula con la tasa: escríbelo en pesos';
    else     elAbono.removeAttribute('title');
  }

  if (rerender) {
    renderFilas();          // los importes se repintan convertidos
    calcularTotales();
  }
}

// Aviso del switch: a qué tasa se está convirtiendo
function actualizarNotaMoneda() {
  const nota = document.getElementById('sm-nota');
  if (!nota) return;
  if (monedaActiva() !== 'USD') { nota.textContent = ''; return; }
  const t = typeof TasaCambio !== 'undefined' ? TasaCambio.get() : 0;
  nota.textContent = `a la tasa de ${formatNum(t)} · los precios se escriben en pesos`;
}

// Documentos que amparan un crédito fiscal: el monto que se reporta a
// la DGII va en pesos, así que verlos en dólares es para cotizar, no
// para facturar. No se bloquea —el switch sigue siendo útil— pero se
// avisa, porque el documento se imprime en la moneda que esté activa.
const TIPOS_FISCALES = ['FACTURA DE CRÉDITO FISCAL', 'FACTURA'];

function esDocFiscal() {
  return TIPOS_FISCALES.includes(document.getElementById('sel-tipo-doc')?.value || '');
}

function cambiarMoneda(m) {
  if (monedaActiva() === m) return;
  aplicarMoneda(m);
  if (m === 'USD' && esDocFiscal()) {
    mostrarToast('Ojo: se imprimirá en dólares. Un comprobante fiscal se reporta en pesos.', true);
  }
  TabManager.marcarSinGuardar();
}

// El switch sólo tiene sentido con un documento abierto
function mostrarSwitchMoneda(mostrar) {
  const sw = document.getElementById('switch-moneda');
  if (sw) sw.style.display = mostrar ? '' : 'none';
}

// =============================================
//  TAMAÑO DE HOJA
//  @page no se puede condicionar con clases, así que la regla
//  se reescribe en una etiqueta <style> propia. Es lo que decide
//  el tamaño real del PDF al imprimir.
// =============================================
const HOJAS = {
  A4:    { css: 'A4',     ancho: 210, alto: 297, nombre: 'A4 (210 × 297 mm)' },
  Carta: { css: 'letter', ancho: 216, alto: 279, nombre: 'Carta (8.5 × 11 pulg)' },
  Legal: { css: 'legal',  ancho: 216, alto: 356, nombre: 'Legal (8.5 × 14 pulg)' }
};

const HOJA_DEFECTO = 'A4';
const ANCHO_BASE_PX = 860;   // ancho en pantalla de una A4 vertical

// =============================================
//  DOCUMENTOS DE MÁS DE UNA HOJA
//
//  En una sola hoja conviene @page { margin: 0 }: sin margen el
//  navegador no tiene dónde imprimir su encabezado y su pie (título,
//  fecha, URL, nº de página), y el margen visual lo pone el padding
//  de .pagina.
//
//  Pero el padding de un bloque sólo se dibuja al principio y al
//  final del bloque, no en cada hoja: en cuanto el documento pasa de
//  una página, la segunda salía con el contenido pegado al borde del
//  papel. Por eso, cuando no cabe en una hoja se cambia a márgenes
//  de @page, que sí se repiten en todas:
//
//    · vertical   → @page (14 mm arriba y abajo de cada hoja)
//    · horizontal → padding de .pagina (así la franja azul del
//                   encabezado sigue llegando a los dos bordes)
//    · 3 mm extra arriba en la primera, para separar el contenido
//      de esa franja azul
// =============================================
const MARGEN_V_MM = 14;   // margen vertical de cada hoja
const MARGEN_H_MM = 16;   // margen lateral (padding de .pagina)
const PAD_SUP_MM  = 3;    // aire bajo la franja azul de la 1ª hoja

// Padding de .pagina al imprimir en ajuste compacto, en px CSS reales.
// Es el calc(12mm + 20px) / calc(10mm + 24px) de
// body:not(.impr-fiel) .pagina en css/estilos.css.
const PAD_VER_COMPACTO_PX = () => _mmAPxReal(12) + 20;
const PAD_LAT_COMPACTO_PX = () => _mmAPxReal(10) + 24;

// La medición reproduce la caja del papel pero no el motor de
// paginación, así que se queda corta por unos píxeles. El margen de
// seguridad va a propósito hacia "se va a dos hojas": equivocarse por
// ese lado sólo encoge un poco el área útil de un documento que igual
// cabe en una; por el otro, la segunda hoja sale pegada al borde.
const HOLGURA_HOJA_PX = 8;

// mm → px CSS reales, los del papel al imprimir. Ojo con _mmAPx(),
// que convierte a la escala de PANTALLA (860px = 210mm).
function _mmAPxReal(mm) {
  return mm * 96 / 25.4;
}

let _multiHoja = false;   // último cálculo de "no cabe en una hoja"

function _mmAPx(mm) {
  return ANCHO_BASE_PX * mm / HOJAS.A4.ancho;
}

// Regla @page para el tamaño y la orientación pedidos
function _reglaPagina(hoja, orientacion, multi) {
  const h = HOJAS[hoja] || HOJAS[HOJA_DEFECTO];
  const o = orientacion === 'landscape' ? 'landscape' : 'portrait';
  if (!multi) return `@page { size: ${h.css} ${o}; margin: 0; }`;

  return `@page { size: ${h.css} ${o}; margin: ${MARGEN_V_MM}mm 0; }
@media print {
  body.doc-multi-hoja:not(.impr-fiel) .pagina {
    padding: ${PAD_SUP_MM}mm ${MARGEN_H_MM}mm 0 !important;
  }
}`;
}

// Alto de la hoja en px de pantalla (el ancho en pantalla ya es
// proporcional al del papel, así que sirve la misma proporción)
function _altoHojaPx(hoja, orientacion) {
  const h  = HOJAS[hoja] || HOJAS[HOJA_DEFECTO];
  const mm = orientacion === 'landscape' ? h.ancho : h.alto;
  return Math.round(ANCHO_BASE_PX * mm / HOJAS.A4.ancho);
}

// ¿El contenido pasa de una hoja? Se mide con la tipografía de
// impresión — la que aplica .vista-impresion — porque el ajuste
// compacto reduce las fuentes y cabe bastante más.
// ¿El documento se va a más de una hoja?
//
// La respuesta decide la regla @page: con una sola hoja va
// margin:0 y el margen lo pone el padding de .pagina; con varias
// hace falta margen por hoja, o la segunda sale pegada al borde.
//
// Medirlo bien exige medirlo con la caja que tendrá EN EL PAPEL, no
// con la de pantalla. El ajuste compacto reflowea el documento al
// ancho del papel (≈670px de contenido en A4 frente a los 780px de
// pantalla): más estrecho, el texto ocupa más alto. Midiéndolo a
// 860px un documento de 12 filas parecía caber en una hoja cuando
// en el papel se iba a dos, y salía sin margen arriba.
function _documentoNoCabe(pag) {
  // En el editor #documento es la propia .pagina; en el HTML
  // exportado la .pagina es otro elemento.
  pag = pag || document.getElementById('documento') || document.querySelector('.pagina');
  if (!pag) return false;

  const { hoja, orientacion } = leerHoja();
  const h       = HOJAS[hoja] || HOJAS[HOJA_DEFECTO];
  const anchoMM = orientacion === 'landscape' ? h.alto  : h.ancho;
  const altoMM  = orientacion === 'landscape' ? h.ancho : h.alto;

  // Se mide con la tipografía de impresión, que es la que aplica
  // .vista-impresion: el ajuste compacto reduce las fuentes.
  const body      = document.body;
  const yaEnVista = body.classList.contains('vista-impresion');
  if (!yaEnVista) body.classList.add('vista-impresion');

  const cs = getComputedStyle(pag);
  let contenido, util;

  if (leerEscalaImpresion() === 'fiel') {
    // Fiel: la hoja impresa es la maqueta de pantalla encogida con
    // zoom, así que se mide tal cual está y se compara contra el
    // alto del papel en esa misma escala proporcional.
    const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    contenido  = pag.scrollHeight - padV;
    util       = _altoHojaPx(hoja, orientacion) - padV;
  } else {
    // Compacto: se le da a .pagina la caja exacta del papel, se mide
    // y se deja como estaba.
    const padVer = PAD_VER_COMPACTO_PX();
    const padLat = PAD_LAT_COMPACTO_PX();
    const anchoPrevio  = pag.style.width;
    const paddingPrevio = pag.style.padding;
    pag.style.width   = _mmAPxReal(anchoMM) + 'px';
    pag.style.padding = padVer + 'px ' + padLat + 'px';
    contenido = pag.scrollHeight - 2 * padVer;
    pag.style.width   = anchoPrevio;
    pag.style.padding = paddingPrevio;
    util = _mmAPxReal(altoMM) - 2 * padVer;
  }

  if (!yaEnVista) body.classList.remove('vista-impresion');

  return contenido > util - HOLGURA_HOJA_PX;
}

// Se llama antes de imprimir (y antes de exportar): decide si el
// documento necesita los márgenes por hoja y reescribe la regla.
function prepararImpresion() {
  _multiHoja = _documentoNoCabe();
  document.body.classList.toggle('doc-multi-hoja', _multiHoja);
  const { hoja, orientacion } = leerHoja();
  aplicarHoja(hoja, orientacion);
  return _multiHoja;
}

// Ancho en pantalla proporcional al papel, para que la vista se parezca
function _anchoHojaPx(hoja, orientacion) {
  const h  = HOJAS[hoja] || HOJAS[HOJA_DEFECTO];
  const mm = orientacion === 'landscape' ? h.alto : h.ancho;
  return Math.round(ANCHO_BASE_PX * mm / HOJAS.A4.ancho);
}

function aplicarHoja(hoja, orientacion) {
  const h = HOJAS[hoja] ? hoja : HOJA_DEFECTO;
  const o = orientacion === 'landscape' ? 'landscape' : 'portrait';

  let est = document.getElementById('estilo-hoja');
  if (!est) {
    est = document.createElement('style');
    est.id = 'estilo-hoja';
    document.head.appendChild(est);   // al final del head: gana sobre estilos.css
  }
  est.textContent = _reglaPagina(h, o, _multiHoja);

  const doc = document.getElementById('documento');
  if (doc) {
    doc.style.width  = _anchoHojaPx(h, o) + 'px';
    doc.dataset.hoja = h;
    doc.dataset.orientacion = o;
  }
}

// Ajuste de impresión: 'compacto' (tipografías reducidas, más texto
// por hoja) o 'fiel' (la hoja se imprime tal como se ve en pantalla).
function aplicarEscalaImpresion(modo) {
  const fiel = modo === 'fiel';
  document.body.classList.toggle('impr-fiel', fiel);
  const doc = document.getElementById('documento');
  if (doc) doc.dataset.escala = fiel ? 'fiel' : 'compacto';
}

function leerEscalaImpresion() {
  return document.getElementById('documento')?.dataset.escala || 'compacto';
}

function cambiarEscalaImpresion() {
  aplicarEscalaImpresion(document.getElementById('opc-sel-escala')?.value);
  TabManager.marcarSinGuardar();
}

function leerHoja() {
  const doc = document.getElementById('documento');
  return {
    hoja:        doc?.dataset.hoja || HOJA_DEFECTO,
    orientacion: doc?.dataset.orientacion || 'portrait'
  };
}

function cambiarHoja() {
  const h = document.getElementById('opc-sel-hoja')?.value;
  const o = document.getElementById('opc-sel-orientacion')?.value;
  aplicarHoja(h, o);
  TabManager.marcarSinGuardar();
}

// =============================================
//  VISTA DE IMPRESIÓN
//  Aplica en pantalla las mismas reglas que @media print,
//  para que lo que se ve sea lo que se imprime.
// =============================================
function toggleVistaImpresion() {
  const activa = document.body.classList.toggle('vista-impresion');
  const btn = document.getElementById('btn-vista');
  if (btn) {
    btn.classList.toggle('activa', activa);
    btn.innerHTML = activa ? '\u270E Volver a editar' : '\u{1F441} Vista final';
  }
}

// =============================================
//  MODAL OPCIONES DE IMPRESIÓN
// =============================================
function abrirModalOpciones() {
  renderModalOpciones();
  const modal = document.getElementById('modal-opciones');
  if (modal) modal.classList.add('visible');
}

function cerrarModalOpciones() {
  const modal = document.getElementById('modal-opciones');
  if (modal) modal.classList.remove('visible');
}

// Cambia de pestaña dentro del modal de opciones
function opcTab(nombre) {
  document.querySelectorAll('.opc-tab').forEach(b => {
    b.classList.toggle('opc-tab-activa', b.dataset.tab === nombre);
  });
  document.querySelectorAll('.opc-panel').forEach(p => {
    p.classList.toggle('opc-panel-visible', p.id === 'opc-panel-' + nombre);
  });
}

function renderModalOpciones() {
  // Toggles de visibilidad (encabezado + totales)
  actualizarTogglesOpciones();

  // Etiqueta de identificación del cliente
  aplicarEtiquetaIdCliente(leerEtiquetaIdCliente());

  // Tamaño de hoja
  renderSelectorHoja();

  // Las opciones del pie de firmas sólo existen en la plantilla LAPS
  const esLaps = Perfiles.plantilla() === 'laps';
  document.querySelectorAll('.opc-solo-laps').forEach(el => {
    el.style.display = esLaps ? '' : 'none';
  });

  // Empresa activa + numeración + datos de empresa / banco
  renderSelectorPerfil();
  renderProximoNumero();
  EmpresaCfg.poblarInputs();

  // Lista de servicios
  const lista  = document.getElementById('opc-lista-servicios');
  if (!lista) return;

  const items = cot.items.filter(f => f.type === 'item');
  if (!items.length) {
    lista.innerHTML = '<p style="padding:8px 0;color:#aaa;font-size:12.5px">No hay servicios agregados.</p>';
    return;
  }

  lista.innerHTML = '';
  items.forEach((f, idx) => {
    const visible = f.visible !== false;
    const desc    = f.desc
      ? (f.desc.length > 42 ? f.desc.slice(0, 42) + '…' : f.desc)
      : '(sin descripción)';
    const div = document.createElement('div');
    div.className = 'opc-item';
    div.innerHTML =
      `<span class="opc-item-num">${idx + 1}</span>` +
      `<span class="opc-item-label" title="${escHTML(f.desc || '')}">${escHTML(desc)}</span>` +
      `<button class="opc-toggle ${visible ? 'opc-toggle-on' : 'opc-toggle-off'}"
               onclick="toggleVisibilidadFila(${f.id})">
         ${visible ? 'Visible' : 'Oculto'}
       </button>`;
    lista.appendChild(div);
  });
}

// Muestra el próximo número de la empresa activa y su vista previa
function renderProximoNumero() {
  const inp = document.getElementById('opc-prox-numero');
  if (!inp) return;
  const manual = !!window._DEFAULTS?.manual;
  inp.disabled = manual;
  inp.value    = manual ? '' : _contadorActual() + 1;
  inp.oninput  = actualizarPreviewNumero;
  actualizarPreviewNumero();
}

function actualizarPreviewNumero() {
  const inp  = document.getElementById('opc-prox-numero');
  const prev = document.getElementById('opc-prox-preview');
  if (!inp || !prev) return;
  if (window._DEFAULTS?.manual) {
    prev.value = 'Se escribe a mano';
    return;
  }
  const n = parseInt(inp.value, 10);
  const prefijo = window._DEFAULTS?.prefijo ?? 'COT-';
  prev.value = (isNaN(n) || n < 1) ? '—' : prefijo + String(n).padStart(3, '0');
}

// Refleja el tamaño de hoja actual en el modal
function renderSelectorHoja() {
  const selH = document.getElementById('opc-sel-hoja');
  const selO = document.getElementById('opc-sel-orientacion');
  if (!selH || !selO) return;

  const selE = document.getElementById('opc-sel-escala');
  if (selE) selE.value = leerEscalaImpresion();

  const actual = leerHoja();
  selH.innerHTML = Object.entries(HOJAS)
    .map(([id, h]) => `<option value="${id}"${id === actual.hoja ? ' selected' : ''}>${escHTML(h.nombre)}</option>`)
    .join('');
  selO.value = actual.orientacion;
}

// Llena el desplegable de empresas del modal
function renderSelectorPerfil() {
  const sel = document.getElementById('opc-sel-perfil');
  if (!sel) return;
  const activo = Perfiles.activoId();
  sel.innerHTML = Perfiles.lista()
    .map(p => `<option value="${p.id}"${p.id === activo ? ' selected' : ''}>${escHTML(p.nombre)}</option>`)
    .join('');

  const exp = document.getElementById('opc-explica-perfil');
  if (exp) {
    const pl = Perfiles.plantilla();
    exp.textContent = pl === 'laps'
      ? 'Plantilla LAPS: logo centrado, columnas UD. M y TOTAL por línea, y pie de firmas.'
      : pl === 'hcl'
      ? 'Plantilla Herrera: factura con CONTENEDOR y PUERTO, columna de fecha de llegada, y pie con Abono y Total Adeudado.'
      : 'Plantilla clásica: logo a la izquierda, totales con excento/gravado y conversión a USD.';
  }
}

function toggleVisibilidadFila(id) {
  const fila = cot.items.find(f => f.id === id);
  if (!fila || fila.type !== 'item') return;
  fila.visible = fila.visible === false;  // false→true, true/undefined→false
  renderFilas();
  renderModalOpciones();
  TabManager.marcarSinGuardar();
}

// =============================================
//  DROPDOWN EXPORTAR
// =============================================
function toggleExportMenu(e) {
  e.stopPropagation();
  document.getElementById('export-menu')?.classList.toggle('visible');
}

function cerrarExportMenu() {
  document.getElementById('export-menu')?.classList.remove('visible');
}

// =============================================
//  EXPORTAR PDF
// =============================================
function exportarPDF() {
  const num   = document.getElementById('doc-numero')?.textContent || 'cotizacion';
  const titulo = document.title;
  document.title = _marcaArchivo() + '-' + num.trim();
  window.print();
  document.title = titulo;
}

// =============================================
//  LISTENERS GLOBALES
// =============================================
function iniciarListeners() {
  iniciarListenersDocumento();
  iniciarListenersGlobales();
}

// Nodos que viven dentro de #documento: se vuelven a enganchar
// cada vez que montarDocumento() regenera el markup.
function iniciarListenersDocumento() {
  document.getElementById('sel-tipo-doc')?.addEventListener('change', function () {
    cambiarTipoDoc(this.value);
    TabManager.marcarSinGuardar();
  });

  document.getElementById('doc-tasa')?.addEventListener('blur', function () {
    const val = parseMonto(this.innerText);
    if (val > 0 && typeof TasaCambio !== 'undefined') TasaCambio.setFija(val);
    else calcularTotales();
    TabManager.marcarSinGuardar();
  });

  document.getElementById('doc-fecha')?.addEventListener('change', () => {
    pintarFechaImpresa('doc-fecha');
    calcularTotales();
    TabManager.marcarSinGuardar();
  });

  document.getElementById('doc-numero')?.addEventListener('blur', function () {
    TabManager.actualizarNumero(this.textContent.trim());
    TabManager.marcarSinGuardar();
  });

  // Badge de tasa abre el modal
  document.getElementById('tasa-indicador')?.addEventListener('click', () => {
    if (typeof TasaCambio !== 'undefined') TasaCambio.mostrarEditor();
  });

  // Marcar sin guardar en todos los contenteditable del documento
  document.getElementById('documento')?.querySelectorAll('[contenteditable]').forEach(el => {
    if (el.id === 'doc-tasa' || el.id === 'doc-numero') return; // ya manejados
    el.addEventListener('input', () => TabManager.marcarSinGuardar());
  });

  // Fecha de vencimiento (sólo plantilla LAPS)
  document.getElementById('doc-vencimiento')?.addEventListener('change', () => {
    pintarFechaImpresa('doc-vencimiento');
    TabManager.marcarSinGuardar();
  });

  // Abono (plantilla Herrera): al escribirlo se recalcula el Total
  // Adeudado, y al salir queda formateado como el resto de importes.
  const abono = document.getElementById('doc-abono');
  if (abono) {
    abono.addEventListener('input', () => {
      // Sólo se escribe en pesos (en dólares la celda no es editable)
      cot.abono = parseMonto(abono.textContent);
      calcularTotales();
    });
    abono.addEventListener('blur', () => {
      cot.abono = parseMonto(abono.textContent);
      abono.textContent = cot.abono ? formatNum(cot.abono) : '';
      calcularTotales();
      TabManager.marcarSinGuardar();
    });
    abono.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); abono.blur(); }
    });
  }

  // El vendedor va en los dos sentidos: lo que se escribe en el
  // documento pasa a ser el defecto de la empresa (Opciones → Empresa
  // y banco) y al contrario. Sólo se sincroniza si de verdad cambió,
  // para que abrir una cotización vieja y pasar por el campo sin
  // editarlo no reescriba el defecto con un nombre antiguo.
  const vendedor = document.getElementById('doc-vendedor');
  if (vendedor) {
    let alEnfocar = '';
    vendedor.addEventListener('focus', () => { alEnfocar = vendedor.textContent.trim(); });
    vendedor.addEventListener('blur', () => {
      const ahora = vendedor.textContent.trim();
      if (ahora === alEnfocar) return;
      EmpresaCfg.fijar('defectos', 'vendedor', ahora);
      const inp = document.getElementById('opc-emp-vendedor');
      if (inp) inp.value = window.EMPRESA?.defectos?.vendedor || '';
      TabManager.marcarSinGuardar();
    });
  }
}

// Se registran una sola vez, sobre document / window.
function iniciarListenersGlobales() {
  // Cerrar dropdown exportar al hacer clic fuera
  document.addEventListener('click', () => cerrarExportMenu());

  // Ctrl+P, el botón PDF y el diálogo del sistema pasan por aquí:
  // es el momento de decidir los márgenes según cuántas hojas ocupa.
  window.addEventListener('beforeprint', () => prepararImpresion());

  // Antes de cerrar: guardar sesión y borrador del estado actual
  window.addEventListener('beforeunload', () => {
    const tab = TabManager.tabs.find(t => t.id === TabManager.activeId);
    if (tab && tab.tipo === 'cotizacion') {
      Borrador.guardarUltimoConocido();      // usa el último estado capturado (síncrono)
    }
    Sesion.guardar(TabManager.tabs, TabManager.activeId);
  });
}

function sincronizarTasa() {
  if (typeof TasaCambio !== 'undefined') {
    TasaCambio.setOficial(window._DEFAULTS?.tasaOficial || 60.65);
  } else {
    setText('doc-tasa', window._DEFAULTS?.tasaOficial || 60.65);
  }
}

// =============================================
//  HELPERS
// =============================================

function hoy() { return new Date().toISOString().slice(0, 10); }

function formatNum(n) {
  return Number(n).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function parseMonto(str) {
  return parseFloat(String(str).replace(/\s/g, '').replace(/,/g, '')) || 0;
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function getCE(id) {
  return document.getElementById(id)?.textContent.trim() || '';
}
function setHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}
function setCE(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}
function setImg(id, src) {
  const el = document.getElementById(id);
  if (el && src) { el.src = src; }
}
function escHTML(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// Nombre de la empresa activa, saneado para usarlo en archivos
function _marcaArchivo() {
  const n = window.EMPRESA?.nombre || window.EMPRESA?.empresa?.nombre || 'Cotizacion';
  return n.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'Cotizacion';
}

// Cada empresa lleva su propia numeración: si compartieran contador,
// el "siguiente" de un perfil arrastraría la numeración del otro.
function _claveContador(perfil) {
  return 'jt_num_counter_' + (perfil || 'default');
}

// Contador de la empresa activa, leyéndolo de nuevo si cambió de perfil
function _contadorActual() {
  const perfil = Perfiles.activoId();
  if (window._cotNumPerfil !== perfil) {
    const d = window._DEFAULTS || {};
    window._cotNumCounter = Math.max(
      (d.siguiente || 1) - 1,
      parseInt(localStorage.getItem(_claveContador(perfil)) || '0', 10) || 0
    );
    window._cotNumPerfil = perfil;
  }
  return window._cotNumCounter;
}

function _generarNumero() {
  const d       = window._DEFAULTS || {};
  const prefijo = d.prefijo ?? 'COT-';
  const perfil  = Perfiles.activoId();

  // Herrera numera a mano (el número es el NCF): se deja en blanco
  // para escribirlo en cada factura.
  if (d.manual) return '';

  window._cotNumCounter = _contadorActual() + 1;
  window._cotNumPerfil  = perfil;
  localStorage.setItem(_claveContador(perfil), window._cotNumCounter);

  return prefijo + String(window._cotNumCounter).padStart(3, '0');
}

// Fija manualmente el próximo número de la empresa activa
function fijarProximoNumero(n) {
  const valor = parseInt(n, 10);
  if (isNaN(valor) || valor < 1) return false;
  const perfil = Perfiles.activoId();
  window._cotNumCounter = valor - 1;
  window._cotNumPerfil  = perfil;
  localStorage.setItem(_claveContador(perfil), window._cotNumCounter);
  return true;
}

// Lee el número más alto guardado (IndexedDB + localStorage) para evitar duplicados
async function _sincronizarContador() {
  const d       = window._DEFAULTS || {};
  const prefijo = d.prefijo ?? 'COT-';
  const perfil  = Perfiles.activoId();

  let max = Math.max(
    (d.siguiente || 1) - 1,
    parseInt(localStorage.getItem(_claveContador(perfil)) || '0', 10) || 0
  );

  try {
    const todas = await CotDB.listar();
    todas.forEach(reg => {
      // Sólo cuentan las de esta empresa. Las guardadas antes de que
      // existieran los perfiles pertenecen al perfil por defecto.
      const suPerfil = reg.datos?.perfil || window.PERFIL_DEFECTO;
      if (suPerfil !== perfil) return;

      const numero = String(reg.numero || '');
      if (prefijo && !numero.startsWith(prefijo)) return;

      const n = parseInt(numero.slice(prefijo.length), 10);
      if (!isNaN(n)) max = Math.max(max, n);
    });
  } catch (e) { /* si IndexedDB aún no tiene datos, seguimos con max */ }

  window._cotNumCounter = max;
  window._cotNumPerfil  = perfil;
}

function _metaDatos(estado) {
  const totDOP = _computarTotal(estado.items, 18);
  return {
    numero:    estado.numero,
    cliente:   estado.cliente,
    cantItems: estado.items.filter(f => f.type === 'item').length,
    totalDOP:  totDOP
  };
}

function _computarTotal(items, itbsPct) {
  let ex = 0, gr = 0;
  items.filter(f => f.type === 'item').forEach(f => {
    const t = (f.monto || 0) * (f.cantidad || 1);
    if (f.tipo === 'gravado') gr += t; else ex += t;
  });
  return ex + gr + gr * (itbsPct / 100);
}

function _formatFecha(iso) {
  if (!iso) return '';
  const d    = new Date(iso);
  const now  = new Date();
  const diff = Math.floor((now - d) / 1000);
  if (diff < 60)          return 'ahora mismo';
  if (diff < 3600)        return `hace ${Math.floor(diff/60)} min`;
  if (diff < 86400)       return `hace ${Math.floor(diff/3600)}h`;
  if (diff < 86400 * 7)   return `hace ${Math.floor(diff/86400)} día${Math.floor(diff/86400)>1?'s':''}`;
  return d.toLocaleDateString('es-DO', { day:'2-digit', month:'short', year:'numeric' });
}

let _toastTimer = null;
function mostrarToast(msg, error = false) {
  const el = document.getElementById('toast-guardado');
  if (!el) return;
  el.textContent = msg;
  el.style.background = error ? '#8B0000' : '#1A6B3C';
  el.style.display = 'block';
  if (_toastTimer) clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2200);
}

// =============================================
//  EXPORTAR HTML EDITABLE (auto-contenido)
// =============================================
async function exportarHTML() {
  const estado   = capturarEstado();
  // Antes de copiar el CSS: así el archivo se lleva la regla @page
  // que le corresponde según cuántas hojas ocupa el documento.
  const multi    = prepararImpresion();
  const numRaw   = estado.numero || 'cotizacion';
  const logoSrc  = await _logoABase64();
  const cssText  = _extractCSS();
  const E        = window.EMPRESA || {};
  const fi       = E.fiscal || {};
  const itbisPct = fi.itbisPorcentaje || 18;
  const tasa     = typeof TasaCambio !== 'undefined' ? TasaCambio.get() : 60.65;
  const vis      = leerOpcionesVis();
  const clasesVis = OPC_VIS.filter(k => vis[k]).map(k => ' sin-' + k).join('');
  const pl        = E.plantilla || 'clasica';
  const claseCond = (esConduce(estado.tipoDoc) ? ' doc-conduce' : '')
                  + (TIPOS_SIN_COBRO.includes(estado.tipoDoc || '') ? ' doc-sin-pago' : '');
  const marca     = E.empresa?.nombre || 'Cotizacion';
  const hoja      = leerHoja();
  const anchoHoja = _anchoHojaPx(hoja.hoja, hoja.orientacion);
  const escala    = leerEscalaImpresion();
  // Se exporta la versión que está activa: los importes ya van
  // convertidos en las filas, así que el archivo calcula en esa misma
  // moneda (ver MONEDA en el script embebido).
  const monedaDoc = monedaActiva();

  // Mismo markup que el editor — ver js/plantilla.js
  const documentoHTML = Plantilla.interior({
    modo:      'export',
    plantilla: pl,
    estado:    estado,
    empresa:   E.empresa,
    banco:     E.banco,
    fiscal:    E.fiscal,
    defectos:  E.defectos,
    logo:      logoSrc,
    tasa:      tasa,
    factor:    factorMoneda(),
    filasHTML: Plantilla.filasExport(estado.items, pl, factorMoneda(), !estado.ocultar.numerar)
  });

  const scriptInline = `(function(){
  var Abonos=(${crearAbonos.toString()})();
  var pagos=${JSON.stringify(estado.abonos || []).replace(/</g, "\\u003c")};
  var ITBIS=${itbisPct};
  var MARCA=${JSON.stringify(_marcaArchivo())};
  var MONEDA=${JSON.stringify(monedaDoc)};
  // Mismo motor de fórmulas del editor — ver js/formula.js
  var Formula=${Formula.fuente()};
  function pM(s){return parseFloat(String(s).replace(/[\s,]/g,''))||0;}
  function fN(n){return Number(n).toLocaleString('es-DO',{minimumFractionDigits:2,maximumFractionDigits:2});}
  function sT(id,v){var el=document.getElementById(id);if(el)el.textContent=v;}
  function sH(id,h){var el=document.getElementById(id);if(el)el.innerHTML=h;}
  window.calcTotales=function(){
    var tasa=pM(document.getElementById('doc-tasa')?.innerText||'60.65')||60.65;
    var ex=0,gr=0;
    document.querySelectorAll('#tabla-body tr[data-tipo]').forEach(function(tr){
      var monto=Formula.valorCelda(tr.querySelector('[data-field="monto"]'));
      var cant=parseFloat((tr.querySelector('[data-field="cantidad"]')||{}).innerText||'1')||1;
      var tot=monto*cant;
      if(tr.dataset.tipo==='gravado') gr+=tot; else ex+=tot;
      var cl=tr.querySelector('[data-field="linea"]');
      if(cl) cl.textContent=fN(tot);
    });
    // Las celdas ya están en la moneda del documento: el total se
    // calcula en esa moneda y la otra sale de la tasa.
    var itbs=gr*(ITBIS/100),tot=ex+gr+itbs;
    var dop=MONEDA==='USD'?tot*tasa:tot;
    var usd=MONEDA==='USD'?tot:(tasa>0?tot/tasa:0);
    sT('tot-excento',fN(ex));sT('tot-gravado',fN(gr));sT('tot-itbis',fN(itbs));
    sT('tot-subtotal',fN(gr));sT('tot-suma',fN(gr+itbs));
    sH('tot-general','<strong>'+fN(tot)+'</strong>');
    sH('tot-dop','<strong>'+fN(dop)+'</strong>');
    sH('tot-usd','<strong>'+fN(usd)+'</strong>');
    Abonos.pintar(pagos,tot,MONEDA==='USD'?${factorMoneda()}:1,MONEDA,function(){},{dop:dop,usd:usd,tasa:MONEDA==='USD'?${1/factorMoneda()}:tasa});
    // Plantilla Herrera: Excento sólo si hay algo exento, abono y adeudado
    document.querySelectorAll('.hcl-fila-excento').forEach(function(tr){
      tr.classList.toggle('hcl-oculto', ex <= 0);
    });
    sT('tot-suma-hcl',fN(tot));
    var ab=pM((document.getElementById('doc-abono')||{}).innerText||'0');
    sH('tot-adeudado','<strong>'+fN(tot-ab)+'</strong>');
  };
  var SIN_COBRO=${JSON.stringify(TIPOS_SIN_COBRO)};
  window.cambiarTipoDoc=function(v){
    sT('doc-titulo-texto',v);sT('cli-tipo-doc-texto',v);
    var pag=document.querySelector('.pagina');
    if(!pag) return;
    pag.classList.toggle('doc-conduce',v==='CONDUCE');
    pag.classList.toggle('doc-sin-pago',SIN_COBRO.indexOf(v)!==-1);
  };
  window.cambiarEtiquetaNcf=function(v){sT('lbl-ncf',(v==='Avance'?'Avance':'NCF')+':');};
  window.imprimir=function(){
    var num=document.getElementById('doc-numero')?.textContent||'cotizacion';
    var t=document.title;document.title=MARCA+'-'+num.trim();window.print();document.title=t;
  };
  document.querySelectorAll('[data-field="cantidad"]').forEach(function(el){
    el.addEventListener('input',window.calcTotales);
  });
  var elAbono=document.getElementById('doc-abono');
  if(elAbono) elAbono.addEventListener('input',window.calcTotales);
  // Los importes aceptan fórmulas también en el archivo exportado
  document.querySelectorAll('[data-field="monto"]').forEach(function(el){
    Formula.engancharCelda(el,{alCambiar:window.calcTotales});
  });
  document.querySelectorAll('.sel-tipo-item').forEach(function(sel){
    sel.addEventListener('change',function(){this.closest('tr').dataset.tipo=this.value;window.calcTotales();});
  });
  // Paginación: el archivo es editable, así que si al agregar texto
  // pasa de una hoja hay que activar los márgenes por hoja (y al
  // revés). Misma lógica que prepararImpresion() en js/app.js.
  // Caja que tendrá la hoja en el papel. Se mide con ELLA, no con la
  // de pantalla: al reflowear a un ancho menor el texto ocupa más
  // alto y si no, el documento parece caber en una hoja y la segunda
  // sale sin margen (ver _documentoNoCabe en js/app.js).
  var FIEL=${escala === 'fiel'};
  var PAG_ANCHO=${_mmAPxReal(hoja.orientacion === 'landscape' ? HOJAS[hoja.hoja].alto : HOJAS[hoja.hoja].ancho).toFixed(1)};
  var PAG_ALTO=${_mmAPxReal(hoja.orientacion === 'landscape' ? HOJAS[hoja.hoja].ancho : HOJAS[hoja.hoja].alto).toFixed(1)};
  var PAD_VER=${PAD_VER_COMPACTO_PX().toFixed(1)};
  var PAD_LAT=${PAD_LAT_COMPACTO_PX().toFixed(1)};
  var ALTO_ESCALA=${_altoHojaPx(hoja.hoja, hoja.orientacion)};
  var HOLGURA=${HOLGURA_HOJA_PX};
  var REGLA_UNA=${JSON.stringify(_reglaPagina(hoja.hoja, hoja.orientacion, false))};
  var REGLA_VARIAS=${JSON.stringify(_reglaPagina(hoja.hoja, hoja.orientacion, true))};
  window.addEventListener('beforeprint',function(){
    var pag=document.querySelector('.pagina');
    if(!pag) return;
    var body=document.body, enVista=body.classList.contains('vista-impresion');
    if(!enVista) body.classList.add('vista-impresion');
    var cs=getComputedStyle(pag), alto, util;
    if(FIEL){
      var padV=parseFloat(cs.paddingTop)+parseFloat(cs.paddingBottom);
      alto=pag.scrollHeight-padV; util=ALTO_ESCALA-padV;
    } else {
      var w0=pag.style.width, p0=pag.style.padding;
      pag.style.width=PAG_ANCHO+'px';
      pag.style.padding=PAD_VER+'px '+PAD_LAT+'px';
      alto=pag.scrollHeight-2*PAD_VER;
      pag.style.width=w0; pag.style.padding=p0;
      util=PAG_ALTO-2*PAD_VER;
    }
    if(!enVista) body.classList.remove('vista-impresion');
    var multi=alto>util-HOLGURA;
    body.classList.toggle('doc-multi-hoja',multi);
    var est=document.getElementById('estilo-hoja');
    if(!est){est=document.createElement('style');est.id='estilo-hoja';document.head.appendChild(est);}
    est.textContent=multi?REGLA_VARIAS:REGLA_UNA;
  });
  // Rótulos de la moneda con la que se exportó
  var SIM=MONEDA==='USD'?'US$':${JSON.stringify(E.fiscal?.simboloMoneda || 'RD$')};
  document.querySelectorAll('.moneda-simbolo').forEach(function(el){el.textContent=SIM;});
  document.querySelectorAll('.moneda-sufijo').forEach(function(el){el.textContent=MONEDA==='USD'?' (US$)':'';});
  window.calcTotales();
})();`;

  const html =
`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1.0"/>
  <title>${escHTML(marca)} — ${escHTML(numRaw)}</title>
  <style>
${cssText}
body{padding-top:52px!important;background:#DEE6EF;}
.exp-bar{position:fixed;top:0;left:0;right:0;height:44px;background:#003A78;display:flex;
  align-items:center;justify-content:space-between;padding:0 24px;z-index:1000;
  box-shadow:0 2px 8px rgba(0,0,0,.35);font-family:Arial,Helvetica,sans-serif;}
.exp-titulo{color:#fff;font-weight:bold;font-size:14px;}
.exp-btns{display:flex;align-items:center;gap:14px;}
.exp-nota{color:#AAC4E8;font-size:11.5px;}
.exp-btn{padding:6px 16px;border:none;border-radius:5px;font-size:13px;font-weight:bold;
  cursor:pointer;font-family:inherit;}
.exp-btn-print{background:#E85421;color:#fff;}
.exp-btn-print:hover{opacity:.85;}
.sin-tasa .tot-izq,.sin-numero .doc-numero-wrap,.sin-ref .fr-fila-ref,.sin-ncf .cli-fila-ncf,
.sin-excento .tot-fila-excento,.sin-gravado .tot-fila-gravado,.sin-itbis .tot-fila-itbis,
.sin-dop .tot-fila-dop,.sin-usd .tot-fila-usd,
.sin-iban .pc-iban,.sin-swift .pc-swift,
.sin-firmas .laps-firmas,.sin-firmas .laps-firma-espacio,
.sin-notas .pago-notas{opacity:.3;}
@media print{
  .exp-bar{display:none!important;}
  body{padding-top:0!important;background:#fff!important;}
  .sin-tasa .tot-izq,.sin-numero .doc-numero-wrap,.sin-ref .fr-fila-ref,
  .sin-ncf .cli-fila-ncf{display:none!important;opacity:1!important;}
  .tot-der{margin-left:auto;}
  .sin-excento .tot-fila-excento,.sin-gravado .tot-fila-gravado,
  .sin-itbis .tot-fila-itbis,
  .sin-dop .tot-fila-dop,.sin-usd .tot-fila-usd,
  .sin-firmas .laps-firmas,.sin-firmas .laps-firma-espacio,
  .sin-notas .pago-notas{display:none!important;}
  .sin-iban .pc-iban,.sin-swift .pc-swift{display:none!important;}
  .sin-iban .pago-cuentas{grid-template-columns:1fr auto!important;}
  .sin-swift .pago-cuentas{grid-template-columns:1fr 1fr!important;}
  .sin-iban.sin-swift .pago-cuentas{grid-template-columns:1fr!important;}
  .sin-swift .pc-iban{border-right:none!important;}
  .sin-iban.sin-swift .pc-cuenta{border-right:none!important;}
  body:not(.impr-fiel) .pagina{width:100%!important;padding:calc(12mm + 20px) calc(10mm + 24px)!important;}
  body.impr-fiel .pagina{zoom:0.9229;}
}
${_reglaPagina(hoja.hoja, hoja.orientacion)}
  </style>
</head>
<body class="${[escala === 'fiel' ? 'impr-fiel' : '', multi ? 'doc-multi-hoja' : '', monedaDoc === 'USD' ? 'doc-usd' : ''].filter(Boolean).join(' ')}">
<div class="exp-bar">
  <span class="exp-titulo">${escHTML(marca)} &mdash; ${escHTML(numRaw)}</span>
  <div class="exp-btns">
    <span class="exp-nota">Los campos son editables &middot; los cambios no se guardan automáticamente</span>
    <button class="exp-btn exp-btn-print" onclick="imprimir()">&#x2B07; Imprimir / PDF</button>
  </div>
</div>

<div class="pagina pl-${pl}${clasesVis}${claseCond}" style="width:${anchoHoja}px">${documentoHTML}</div>

<script>${scriptInline}<` + `/script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `${_marcaArchivo()}-${numRaw.replace(/[^a-z0-9\-_]/gi, '_')}.html`;
  a.click();
  URL.revokeObjectURL(url);
  mostrarToast('✓ HTML descargado');
}

async function _logoABase64() {
  return new Promise(resolve => {
    const img = document.getElementById('doc-logo');
    if (!img || !img.naturalWidth) { resolve(''); return; }
    try {
      const canvas = document.createElement('canvas');
      canvas.width  = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    } catch(e) { resolve(''); }
  });
}

function _extractCSS() {
  let css = '';
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules || []) {
        css += rule.cssText + '\n';
      }
    } catch(e) { /* cross-origin, skip */ }
  }
  return css;
}
