// Recuperación local de facturas PDF. Nunca ejecuta contenido del archivo.
window.ImportarPDF = (() => {
  let dialogo, datos, cargando = false;
  const numero = s => Number(String(s).replace(/[^\d.,-]/g, '').replace(/,/g, '')) || 0;
  const normal = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const dinero = s => /^-?\d[\d,]*\.\d{2}$/.test(s.trim());
  const script = src => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src; el.onload = resolve;
    el.onerror = () => { el.remove(); reject(new Error('No se pudo cargar el lector PDF.')); };
    document.head.append(el);
  });
  async function lector() {
    if (!window.pdfjsWorker) await script('vendor/pdfjs/build/pdf.worker.js');
    if (!window.pdfjsLib) await script('vendor/pdfjs/build/pdf.js');
    return window.pdfjsLib;
  }
  function lineas(items) {
    const grupos = [];
    for (const t of items.filter(t => t.str?.trim()).sort((a,b) => b.transform[5]-a.transform[5])) {
      const y = t.transform[5];
      let g = grupos.find(g => Math.abs(g.y-y) < 3);
      if (!g) grupos.push(g = { y, partes: [] });
      g.partes.push({ texto: t.str.trim(), x: t.transform[4] });
    }
    return grupos.map(g => {
      g.partes.sort((a,b) => a.x-b.x);
      return { ...g, texto: g.partes.map(p => p.texto).join(' ') };
    });
  }
  function analizar(paginas) {
    const todas = paginas.flat(), texto = todas.map(l => l.texto).join('\n');
    const perfil = Perfiles.lista().find(p => p.razon && texto.toUpperCase().includes(p.razon.toUpperCase()));
    const d = { perfil: perfil?.id || Perfiles.activoId(), tipoDoc: 'FACTURA', numero: '', cliente: '', fecha: hoy(), items: [], moneda: 'DOP', tasaOficial: TasaCambio.getOficial(), tasaFija: null };
    const n = texto.match(/\b(?:B\d{10}|E\d{12}|COT-\d+)\b/i);
    d.numero = n?.[0] || '';
    if (/CREDITO FISCAL/.test(normal(texto))) d.tipoDoc = 'FACTURA DE CRÉDITO FISCAL';
    const f = texto.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
    if (f) {
      const mes = +f[2] > 12 ? f[1] : f[2], dia = +f[2] > 12 ? f[2] : f[1];
      d.fecha = `${f[3]}-${mes.padStart(2,'0')}-${dia.padStart(2,'0')}`;
    }
    const cli = todas.findIndex(l => /^(CLIENTE|SENORES|RAZON SOCIAL)\s*:?/.test(normal(l.texto)));
    if (cli >= 0) {
      const l = todas[cli], inline = l.partes[0].texto.replace(/^(cliente|señores|raz[oó]n social)\s*:?\s*/i,'');
      const lateral = l.partes.slice(1).findIndex(p => /^(NCF|FECHA|CONTENEDOR|RNC)\s*:?$/.test(normal(p.texto)));
      const mismaLinea = l.partes.slice(1, lateral < 0 ? undefined : lateral+1).filter(p => p.x < l.partes[0].x+270).map(p => p.texto).join(' ');
      d.cliente = inline || mismaLinea || todas[cli+1]?.partes.filter(p => p.x < l.partes[0].x+270).map(p => p.texto).join(' ') || '';
      // Sólo leer identificaciones dentro del bloque del cliente, nunca el RNC de la empresa.
      const desdeCliente = todas.slice(cli);
      const finCabecera = desdeCliente.findIndex(l => /DESCRIPCION|DETALLES/.test(normal(l.texto)));
      const cabecera = finCabecera < 0 ? desdeCliente : desdeCliente.slice(0, finCabecera);
      function campo(patron) {
        for (const l of cabecera) {
          const i = l.partes.findIndex(p => patron.test(normal(p.texto)));
          if (i < 0) continue;
          const p = l.partes[i], inline = p.texto.replace(/^[^:]+:\s*/, '');
          if (p.texto.includes(':') && inline) return inline;
          const siguiente = l.partes[i+1];
          if (siguiente && siguiente.x-p.x<210 && !siguiente.texto.includes(':')) return siguiente.texto;
        }
        return '';
      }
      d.rncCli = campo(/^(RNC|RUC|CEDULA|PASAPORTE)\s*:/);
      d.idCliente = cabecera.some(l => /^RUC\s*:/.test(normal(l.texto))) ? 'RUC' : 'RNC';
      d.telCli = campo(/^(TEL\.?|TELEFONO)\s*:/);
      d.dirCliente = campo(/^DIRECCION\s*:/);
      d.ref = campo(/^REFERENCIA\s*:/);
      d.ncf = campo(/^NCF\s*:/);
    }
    let columnas = null;
    for (const pagina of paginas) {
      let enTabla = false;
      for (const l of pagina) {
        const t = normal(l.texto);
        if (/(DESCRIPCION|DETALLES|DESCRIPCIONES)/.test(t) && /(MONTO|PRECIO|TOTAL|IMPORTE)/.test(t)) {
          enTabla = true;
          columnas = {
            desc: l.partes.find(p => /DESCRIPCION|DETALLES/.test(normal(p.texto)))?.x || 0,
            monto: l.partes.find(p => /MONTO|PRECIO|IMPORTE/.test(normal(p.texto)))?.x,
            cantidad: l.partes.find(p => /^CANT/.test(normal(p.texto)))?.x,
            llegada: l.partes.find(p => /LLEGADA|UD\.? M|UNIDAD/.test(normal(p.texto)))?.x
          };
          continue;
        }
        if (!enTabla) continue;
        if (/^(SUBTOTAL|EXCENTO|EXENTO|GRAVADO|IT[E]?BIS|TOTAL|TASA|FORMA DE PAGO|DATOS BANCARIOS|ABONO)/.test(t)) { enTabla = false; continue; }
        const montos = l.partes.filter(p => dinero(p.texto));
        if (!montos.length) {
          const anterior = d.items[d.items.length-1];
          if (anterior && l.partes[0].x < (columnas.monto || 400)-30) anterior.desc += '\n'+l.texto;
          continue;
        }
        const precio = columnas.monto == null ? montos[0] : montos.reduce((a,b) => Math.abs(a.x-columnas.monto)<Math.abs(b.x-columnas.monto)?a:b);
        const limite = Math.min((columnas.cantidad ?? Infinity)-20, (columnas.llegada ?? Infinity)-20, precio.x-5);
        const desc = l.partes.filter(p => p.x < limite && !/^\d+[.)]?$/.test(p.texto)).map(p => p.texto).join(' ');
        if (!desc) continue;
        const cantidad = columnas.cantidad == null ? 1 : numero(l.partes.find(p => Math.abs(p.x-columnas.cantidad)<22)?.texto || '1');
        d.items.push({ id: d.items.length+1, type:'item', desc, cantidad: cantidad || 1, monto: numero(precio.texto), tipo:'exento', formula:'', unidad: columnas.llegada == null ? '' : l.partes.find(p => Math.abs(p.x-columnas.llegada)<35)?.texto || '' });
      }
    }
    const total = todas.find(l => /^TOTAL\s*(DOP|RD\$|GENERAL)/.test(normal(l.partes[0]?.texto || '')))
      || todas.find(l => /^(TOTAL\s*IT[E]?BIS|TOTAL$)/.test(normal(l.partes[0]?.texto || '')));
    return { datos:d, texto, total: total?.texto || '' };
  }
  function crearDialogo() {
    if (dialogo) return;
    dialogo = document.createElement('dialog');
    dialogo.className = 'pdf-importar';
    dialogo.setAttribute('aria-labelledby', 'pdf-titulo');
    dialogo.setAttribute('aria-describedby', 'pdf-descripcion');
    dialogo.innerHTML = `<form method="dialog" novalidate>
      <header class="pdf-cabecera">
        <div><span class="pdf-antetitulo">Importar documento</span><h2 id="pdf-titulo">Cargar factura PDF</h2>
        <p id="pdf-descripcion">Revisa los datos recuperados antes de abrir la factura en el editor.</p></div>
        <button class="pdf-cerrar" value="close" aria-label="Cerrar importación" title="Cerrar">×</button>
      </header>
      <div class="pdf-contenido">
      <div class="pdf-archivo-fila">
        <label class="pdf-selector-archivo"><span>Seleccionar PDF</span><input type="file" accept=".pdf,application/pdf" id="pdf-archivo" aria-label="Factura PDF"></label>
        <div class="pdf-archivo-info"><strong id="pdf-nombre-archivo">Ningún archivo seleccionado</strong><span>PDF con texto · Hasta 30 MB · Lectura local</span></div>
      </div>
      <p id="pdf-estado" class="pdf-estado" role="status" aria-live="polite"></p>
      <div id="pdf-revision" hidden>
        <section class="pdf-datos" aria-labelledby="pdf-datos-titulo">
        <h3 id="pdf-datos-titulo">Datos de la factura</h3>
        <div class="pdf-campos">
          <label class="pdf-campo-empresa">Empresa <select id="pdf-perfil"></select></label>
          <label class="pdf-campo-numero">Número <input id="pdf-numero"></label>
          <label class="pdf-campo-fecha">Fecha <input type="date" id="pdf-fecha"></label>
          <label class="pdf-campo-cliente">Cliente <input id="pdf-cliente"></label>
          <label class="pdf-campo-moneda">Moneda <select id="pdf-moneda"><option>DOP</option><option>USD</option></select></label>
          <label class="pdf-campo-tasa">Tasa RD$ por US$ <input type="number" id="pdf-tasa" min="0.01" step="0.01"></label>
        </div>
        </section>
        <section class="pdf-servicios" aria-labelledby="pdf-servicios-titulo">
        <div class="pdf-servicios-cabecera">
        <h3 id="pdf-servicios-titulo">Servicios <span id="pdf-cantidad"></span></h3>
        <div class="pdf-impuestos" role="group" aria-label="Impuesto para todos los servicios">
          <span>Aplicar a todos</span>
          <button type="button" id="pdf-todo-exento">Todo exento</button>
          <button type="button" id="pdf-todo-gravado">Todo gravado</button>
        </div></div>
        <p class="pdf-ayuda">Precios antes de ITBIS. Selecciona el impuesto de cada servicio y compara el total con tu PDF.</p>
        <div class="pdf-tabla" role="region" aria-label="Servicios de la factura" tabindex="0"><table><colgroup><col class="pdf-col-descripcion"><col class="pdf-col-cantidad"><col class="pdf-col-precio"><col class="pdf-col-impuesto"><col class="pdf-col-quitar"></colgroup><thead><tr><th scope="col">Descripción</th><th scope="col">Cantidad</th><th scope="col">Precio</th><th scope="col">Impuesto</th><th scope="col"><span class="pdf-sr">Acciones</span></th></tr></thead><tbody id="pdf-filas"></tbody></table></div>
        <div class="pdf-servicios-pie">
        <button type="button" id="pdf-agregar">+ Servicio</button>
        <span id="pdf-pendientes" role="status"></span></div>
        <p id="pdf-original" class="pdf-referencia"></p>
        </section>
        <details class="pdf-texto-original"><summary>Consultar texto extraído del PDF</summary><pre id="pdf-texto"></pre></details>
        <p class="pdf-ayuda pdf-nota">Las fórmulas originales no se recuperan. Si eliges USD, los precios se convertirán a pesos con la tasa indicada.</p>
      </div>
      </div>
      <footer class="pdf-acciones">
        <div class="pdf-resumen"><span id="pdf-total-etiqueta">Total calculado</span><strong id="pdf-total">—</strong></div>
        <div class="pdf-botones"><button value="cancel">Cancelar</button><button class="pdf-btn-principal" type="button" id="pdf-confirmar" disabled>Abrir en el editor <span aria-hidden="true">→</span></button></div>
      </footer>
      </form>`;
    document.body.append(dialogo);
    dialogo.querySelector('#pdf-archivo').onchange = leer;
    dialogo.querySelector('#pdf-confirmar').onclick = confirmar;
    const aplicarImpuesto = tipo => {
      el('filas').querySelectorAll('select').forEach(s => s.value = tipo);
      totales();
    };
    el('todo-exento').onclick = () => aplicarImpuesto('exento');
    el('todo-gravado').onclick = () => aplicarImpuesto('gravado');
    dialogo.querySelector('#pdf-agregar').onclick = () => fila({desc:'',cantidad:1,monto:0,tipo:'exento'});
    dialogo.addEventListener('input', totales);
    dialogo.addEventListener('change', totales);
  }
  const el = id => dialogo.querySelector('#pdf-'+id);
  function fila(item) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td><textarea aria-label="Descripción"></textarea></td><td><input aria-label="Cantidad" type="number" min="0.001" step="any"></td><td><input aria-label="Precio" type="number" step="0.01"></td><td><select aria-label="Impuesto"><option value="">Revisar…</option><option value="exento">Exento</option><option value="gravado">Gravado</option></select></td><td><button type="button" aria-label="Quitar servicio">×</button></td>';
    tr.querySelector('textarea').value = item.desc;
    const inputs = tr.querySelectorAll('input'); inputs[0].value = item.cantidad; inputs[1].value = item.monto;
    tr.querySelector('select').value = '';
    tr.dataset.unidad = item.unidad || '';
    tr.querySelector('button').onclick = () => { tr.remove(); totales(); };
    el('filas').append(tr); totales();
  }
  function items() {
    return [...el('filas').rows].map((tr,i) => ({id:i+1,type:'item',desc:tr.querySelector('textarea').value.trim(),cantidad:Number(tr.querySelectorAll('input')[0].value),monto:Number(tr.querySelectorAll('input')[1].value),tipo:tr.querySelector('select').value,formula:'',unidad:tr.dataset.unidad}));
  }
  function totales() {
    if (!datos) return;
    const servicios = items();
    const pct = window.PERFILES?.[el('perfil').value]?.fiscal?.itbisPorcentaje ?? 18;
    el('total').textContent = el('moneda').value+' '+_computarTotal(servicios, pct).toLocaleString('es-DO',{minimumFractionDigits:2,maximumFractionDigits:2});
    const pendientes = servicios.filter(f => !f.tipo).length;
    el('total-etiqueta').textContent = pendientes ? 'Total provisional · Revisa los impuestos' : 'Total calculado';
    el('cantidad').textContent = servicios.length;
    el('pendientes').textContent = pendientes ? `${pendientes} ${pendientes === 1 ? 'servicio sin impuesto por revisar' : 'servicios sin impuesto por revisar'}` : 'Impuestos revisados';
    el('pendientes').classList.toggle('pdf-revisado', !pendientes);
    el('filas').querySelectorAll('select').forEach(s => s.classList.toggle('pdf-sin-impuesto', !s.value));
    ['exento','gravado'].forEach(tipo => el('todo-'+tipo).setAttribute('aria-pressed', String(servicios.length > 0 && servicios.every(f => f.tipo === tipo))));
  }
  async function leer() {
    if (cargando) return;
    const archivo = el('archivo').files[0]; if (!archivo) return;
    el('nombre-archivo').textContent = archivo.name;
    el('estado').classList.remove('pdf-error');
    dialogo.classList.remove('pdf-listo');
    datos = null; el('revision').hidden = true; el('confirmar').disabled = true;
    if (archivo.size > 30*1024*1024) { el('estado').textContent = 'El PDF supera el límite de 30 MB.'; return; }
    cargando = true; el('archivo').disabled = true; el('estado').textContent = 'Leyendo PDF…';
    let tarea;
    try {
      const pdfjs = await lector();
      tarea = pdfjs.getDocument({data:new Uint8Array(await archivo.arrayBuffer()),isEvalSupported:false,useSystemFonts:true});
      const pdf = await tarea.promise;
      if (pdf.numPages > 100) throw new Error('El PDF supera el límite de 100 páginas.');
      const paginas = [];
      for (let i=1;i<=pdf.numPages;i++) paginas.push(lineas((await (await pdf.getPage(i)).getTextContent()).items));
      const resultado = analizar(paginas);
      if (!resultado.texto.trim()) throw new Error('Este PDF no contiene texto legible. Los documentos escaneados necesitan reconocimiento de texto (OCR).');
      datos = resultado.datos;
      el('perfil').replaceChildren(...Perfiles.lista().map(p => new Option(p.nombre,p.id)));
      for (const k of ['perfil','numero','cliente','fecha','moneda']) el(k).value = datos[k];
      el('tasa').value = TasaCambio.get();
      el('filas').replaceChildren(); datos.items.forEach(fila);
      el('texto').textContent = resultado.texto;
      el('original').textContent = resultado.total ? 'Referencia del PDF: '+resultado.total : 'Consulta el total en el texto extraído o en el PDF original.';
      el('revision').hidden = false; el('confirmar').disabled = false;
      dialogo.classList.add('pdf-listo');
      el('estado').textContent = `${datos.items.length} servicios detectados. Puedes corregir los datos antes de continuar.`;
      totales();
    } catch (e) {
      el('estado').classList.add('pdf-error');
      el('estado').textContent = e.name === 'PasswordException' ? 'El PDF está protegido. Guarda una copia sin contraseña para cargarlo.' : 'No se pudo leer el PDF: '+e.message;
    } finally {
      if (tarea) await tarea.destroy();
      cargando = false; el('archivo').disabled = false;
    }
  }
  async function confirmar() {
    const filas = items(), tasa = Number(el('tasa').value);
    if (!el('numero').value.trim() || !el('cliente').value.trim() || !el('fecha').value || !filas.length || filas.some(f => !f.desc || !f.tipo || !Number.isFinite(f.monto) || !Number.isFinite(f.cantidad) || f.cantidad<=0) || !Number.isFinite(tasa) || tasa<=0) {
      el('estado').classList.add('pdf-error');
      el('estado').textContent = 'Completa número, cliente, fecha, tasa e impuesto de cada servicio, con cantidades válidas.';
      dialogo.querySelector('.pdf-contenido').scrollTop = 0;
      return;
    }
    el('confirmar').disabled = true;
    try {
      const estado = {...datos,items:filas,tasaFija:tasa};
      for (const k of ['perfil','numero','cliente','fecha','moneda']) estado[k] = el(k).value.trim();
      if (estado.moneda === 'USD') estado.items.forEach(f => f.monto = Math.round(f.monto*tasa*100)/100);
      await TabManager.nuevaTab(estado, null);
      dialogo.close(); mostrarToast('✓ Factura recuperada. Revisa el documento y pulsa Guardar.');
    } catch (e) { el('estado').classList.add('pdf-error'); el('estado').textContent = 'No se pudo abrir la factura: '+e.message; }
    finally { el('confirmar').disabled = false; }
  }
  function abrir() {
    crearDialogo();
    if (!cargando) { datos = null; el('archivo').value=''; el('revision').hidden=true; el('estado').textContent=''; el('confirmar').disabled=true; el('nombre-archivo').textContent='Ningún archivo seleccionado'; el('total').textContent='—'; dialogo.classList.remove('pdf-listo'); }
    if (!cargando) { el('estado').classList.remove('pdf-error'); el('total-etiqueta').textContent='Total calculado'; }
    dialogo.showModal();
  }
  return { abrir, analizar, lineas };
})();
