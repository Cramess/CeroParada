const VIEW_META = {
  dashboard: ['Panel de Control', 'Visibilidad en tiempo real del taller y métricas ODS 9'],
  maquinas: ['Máquinas y Códigos QR', 'Inventario digital de equipos, horas de uso e historial'],
  preventivo: ['Mantenimiento Preventivo', 'Calendario y alertas automáticas por fecha o por horas de uso'],
  fallas: ['Reporte de Fallas (Móvil)', 'Registro inmediato desde celular y gestión de órdenes de trabajo'],
  inventario: ['Inventario y Reportes', 'Control básico de repuestos y exportación de datos'],
};

let maquinasCache = [];
let incidenciasCache = [];
let repuestosCache = [];
let fotoDataUrlActual = null;
let externasCache = {
  tipoCambio: { usdPen: 3.75, fuente: 'Referencial', enVivo: false, actualizado: '' },
  clima: { ciudad: 'Lima, Perú', temperatura: null, humedad: null, alertaHumedad: false, recomendacion: '', enVivo: false },
  lanIp: '127.0.0.1',
};

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Error en la solicitud');
  return data;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function switchView(viewName) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.getElementById(`view-${viewName}`).classList.add('active');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  const [title, subtitle] = VIEW_META[viewName] || ['CeroParada', ''];
  document.getElementById('view-title').textContent = title;
  document.getElementById('view-subtitle').textContent = subtitle;

  if (viewName === 'dashboard') loadDashboard();
  if (viewName === 'maquinas') loadMaquinas();
  if (viewName === 'preventivo') loadPlanes();
  if (viewName === 'fallas') loadIncidencias();
  if (viewName === 'inventario') loadRepuestos();
}

function badge(text, cls) {
  return `<span class="badge badge-${cls}">${text.replace('_', ' ')}</span>`;
}

// ============================================================
// 1. DASHBOARD + APIS EXTERNAS GRATUITAS (Open-Meteo + ExchangeRate)
// ============================================================
async function loadExternas(force = false) {
  try {
    externasCache = await api(force ? '/api/externas?refresh=1' : '/api/externas');
  } catch {
    // Mantiene valores por defecto si falla
  }
  renderLiveApisStrip();
}

function renderLiveApisStrip() {
  const el = document.getElementById('live-apis-strip');
  if (!el) return;
  const { clima, tipoCambio } = externasCache;
  const climaBadge = clima.enVivo
    ? clima.alertaHumedad
      ? badge('Humedad alta', 'alta')
      : badge('Estable', 'al_dia')
    : badge('Offline', 'media');
  const fxBadge = tipoCambio.enVivo ? badge('En vivo', 'al_dia') : badge('Referencial', 'media');

  el.innerHTML = `
    <div class="card live-card">
      <div class="live-card-head">
        <div>
          <span class="kpi-label">Ambiente en Planta (${clima.ciudad})</span>
          <div class="live-metric">${clima.enVivo ? `${clima.temperatura} °C · ${clima.humedad}% HR` : 'Sin conexión'}</div>
        </div>
        ${climaBadge}
      </div>
      <p class="muted">${clima.recomendacion}</p>
    </div>

    <div class="card live-card">
      <div class="live-card-head">
        <div>
          <span class="kpi-label">Tipo de Cambio (USD → PEN)</span>
          <div class="live-metric">1 USD = S/ ${Number(tipoCambio.usdPen).toFixed(3)}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          ${fxBadge}
          <button class="btn-link" onclick="refrescarExternas()">Actualizar</button>
        </div>
      </div>
      <p class="muted">Fuente: ${tipoCambio.fuente} · Referencia para cotización de repuestos importados.</p>
    </div>
  `;
}

async function refrescarExternas() {
  showToast('Actualizando clima y tipo de cambio...');
  await loadExternas(true);
  showToast('Datos externos actualizados');
}

async function loadDashboard() {
  const [data] = await Promise.all([api('/api/dashboard'), loadExternas(false)]);
  document.getElementById('empresa-nombre').textContent = data.empresa?.nombre || 'Mi Taller MYPE';
  const k = data.kpis;
  const costoUsd = (k.costoTotal / (externasCache.tipoCambio.usdPen || 3.75)).toFixed(2);

  document.getElementById('kpi-grid').innerHTML = `
    <div class="kpi-card ok">
      <div class="kpi-label">Máquinas Activas</div>
      <div class="kpi-value">${k.activas} / ${k.totalMaquinas}</div>
      <div class="kpi-sub">Disponibilidad: ${k.disponibilidad}%</div>
    </div>
    <div class="kpi-card ${k.alertasPreventivas > 0 ? 'warn' : 'ok'}">
      <div class="kpi-label">Alertas Preventivas</div>
      <div class="kpi-value">${k.alertasPreventivas}</div>
      <div class="kpi-sub">Cumplimiento: ${k.cumplimientoPreventivo}%</div>
    </div>
    <div class="kpi-card ${k.incidenciasAbiertas > 0 ? 'danger' : 'ok'}">
      <div class="kpi-label">Incidencias Abiertas</div>
      <div class="kpi-value">${k.incidenciasAbiertas}</div>
      <div class="kpi-sub">Parada total: ${k.horasParadaTotal} h · MTTR: ${k.mttr} h</div>
    </div>
    <div class="kpi-card ods">
      <div class="kpi-label">Repuestos Críticos</div>
      <div class="kpi-value">${k.repuestosCriticos}</div>
      <div class="kpi-sub">Costo mant.: S/ ${k.costoTotal.toFixed(2)} (USD ${costoUsd})</div>
    </div>
  `;

  // Alertas preventivas
  const alertasEl = document.getElementById('dash-alertas');
  alertasEl.innerHTML = data.alertasPreventivas.length
    ? data.alertasPreventivas
        .map(
          (p) => `
        <div class="list-item">
          <div class="list-item-main">
            <strong>${p.maquina_codigo} — ${p.maquina_nombre}</strong>
            <span>${p.titulo}</span>
            <span class="muted">${p.detalle}</span>
          </div>
          ${badge(p.alerta, p.alerta)}
        </div>`
        )
        .join('')
    : '<p class="muted">No hay alertas pendientes. Todo el taller está al día.</p>';

  // Incidencias recientes
  const incEl = document.getElementById('dash-incidencias');
  incEl.innerHTML = data.incidenciasRecientes
    .map(
      (i) => `
      <div class="list-item">
        <div class="list-item-main">
          <strong>${i.maquina_codigo} — ${i.maquina_nombre}</strong>
          <span>${i.descripcion}</span>
          <span class="muted">${i.reportado_por || 'Taller'} · ${i.fecha_reporte}</span>
        </div>
        <div>${badge(i.estado, i.estado)}</div>
      </div>`
    )
    .join('');

  // Gráfico horizontal: Horas de parada y costo por máquina
  const chartEl = document.getElementById('dash-chart-maquinas');
  const rows = data.porMaquina || [];
  const maxHoras = Math.max(1, ...rows.map((r) => Number(r.horas_parada) || 0));
  chartEl.innerHTML = rows.length
    ? rows
        .map((r) => {
          const hrs = Number(r.horas_parada) || 0;
          const pct = Math.max(hrs > 0 ? 6 : 0, Math.round((hrs / maxHoras) * 100));
          const level = hrs >= 5 ? 'high' : hrs >= 2 ? 'mid' : '';
          return `
            <div class="chart-row">
              <div class="chart-row-head">
                <strong>${r.codigo} — ${r.nombre}</strong>
                <span class="muted"><strong>${hrs.toFixed(1)} h</strong> · S/ ${Number(r.costo_total).toFixed(2)} (${r.total_eventos} eventos)</span>
              </div>
              <div class="chart-bar-bg">
                <div class="chart-bar-fill ${level}" style="width:${pct}%"></div>
              </div>
            </div>`;
        })
        .join('')
    : '<p class="muted">Aún no hay datos de paradas registrados.</p>';

  // Barra de disponibilidad
  const total = Math.max(1, k.totalMaquinas);
  const pOk = (k.activas / total) * 100;
  const pMant = (k.enMantenimiento / total) * 100;
  const pDet = (k.detenidas / total) * 100;
  document.getElementById('dash-disponibilidad').innerHTML = `
    <p class="muted">Distribución actual del estado operativo de la maquinaria:</p>
    <div class="bar-track">
      <div class="bar-seg-ok" style="width:${pOk}%"></div>
      <div class="bar-seg-warn" style="width:${pMant}%"></div>
      <div class="bar-seg-bad" style="width:${pDet}%"></div>
    </div>
    <div class="legend-row">
      <span class="legend-item"><span class="dot dot-ok"></span>Activas: <strong>${k.activas}</strong></span>
      <span class="legend-item"><span class="dot dot-warn"></span>En mantenimiento: <strong>${k.enMantenimiento}</strong></span>
      <span class="legend-item"><span class="dot dot-bad"></span>Detenidas: <strong>${k.detenidas}</strong></span>
    </div>
  `;

  // Repuestos críticos
  const repEl = document.getElementById('dash-repuestos');
  repEl.innerHTML = data.repuestosBajos.length
    ? data.repuestosBajos
        .map(
          (r) => `
        <div class="list-item">
          <div class="list-item-main">
            <strong>${r.codigo} — ${r.nombre}</strong>
            <span class="muted">Stock actual: ${r.stock_actual} ${r.unidad} (mínimo: ${r.stock_minimo})</span>
          </div>
          ${badge('Reponer', 'alta')}
        </div>`
        )
        .join('')
    : '<p class="muted">Todos los repuestos tienen stock saludable.</p>';
}

// ============================================================
// 2. MÁQUINAS Y QR
// ============================================================
async function loadMaquinas() {
  maquinasCache = await api('/api/maquinas');
  populateMachineSelects();
  renderTablaMaquinas();
}

function renderTablaMaquinas() {
  const q = (document.getElementById('buscar-maquina')?.value || '').trim().toLowerCase();
  const filtered = q
    ? maquinasCache.filter(
        (m) =>
          m.codigo.toLowerCase().includes(q) ||
          m.nombre.toLowerCase().includes(q) ||
          (m.area || '').toLowerCase().includes(q)
      )
    : maquinasCache;

  const tbody = document.getElementById('tabla-maquinas');
  tbody.innerHTML = filtered.length
    ? filtered
        .map(
          (m) => `
        <tr>
          <td><strong>${m.codigo}</strong></td>
          <td>
            <strong>${m.nombre}</strong><br/>
            <span class="muted">${m.marca_modelo || ''}</span>
          </td>
          <td>${m.area || '-'}</td>
          <td>${badge(m.estado, m.estado)}</td>
          <td>
            <strong>${m.horas_uso} h</strong>
            <button class="btn-link" onclick="sumarHoras(${m.id}, ${m.horas_uso})">+8h</button>
          </td>
          <td class="actions-cell">
            <button class="btn btn-outline btn-sm" onclick="verHistorial(${m.id})">Historial (${m.total_registros})</button>
            <button class="btn btn-primary btn-sm" onclick="verQR('${m.codigo}', '${m.nombre.replace(/'/g, '')}')">QR</button>
          </td>
        </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="muted">No se encontraron máquinas con ese criterio.</td></tr>';
}

function populateMachineSelects() {
  const options = maquinasCache
    .map((m) => `<option value="${m.id}" data-codigo="${m.codigo}">${m.codigo} — ${m.nombre}</option>`)
    .join('');
  ['plan-maquina-select', 'falla-maquina-select'].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel) sel.innerHTML = options;
  });
}

async function sumarHoras(id, actuales) {
  await api(`/api/maquinas/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ horas_uso: actuales + 8 }),
  });
  showToast('Se sumaron +8 horas de operación');
  loadMaquinas();
}

function verFoto(url, titulo) {
  openModal(
    titulo || 'Evidencia Fotográfica',
    `<div style="text-align:center;">
      <img src="${url}" alt="Evidencia" style="max-width:100%;max-height:65vh;border-radius:6px;border:1px solid #dce3ec;" />
    </div>`
  );
}

async function verHistorial(id) {
  const data = await api(`/api/maquinas/${id}/historial`);
  const m = data.maquina;
  const rows = data.historial.length
    ? data.historial
        .map(
          (h) => `
        <div class="list-item">
          <div class="list-item-main">
            <div>${badge(h.tipo, h.tipo === 'preventivo' ? 'al_dia' : 'media')} ${badge(h.estado, h.estado)}</div>
            <strong>${h.descripcion}</strong>
            <span class="muted">${h.fecha_reporte} · Parada: ${h.horas_parada}h · Costo: S/ ${Number(h.costo_estimado).toFixed(2)}</span>
          </div>
          ${
            h.evidencia_foto
              ? `<img src="${h.evidencia_foto}" class="thumb-img" alt="Evidencia" onclick="verFoto('${h.evidencia_foto}', 'Evidencia — ${m.codigo}')" />`
              : ''
          }
        </div>`
        )
        .join('')
    : '<p class="muted">Aún no hay registros de mantenimiento para esta máquina.</p>';

  openModal(
    `Historial — ${m.codigo} (${m.nombre})`,
    `<p class="muted" style="margin-bottom:12px;">Área: ${m.area} · Horas acumuladas: <strong>${m.horas_uso} h</strong></p>
     <div class="list-stack">${rows}</div>`
  );
}

// Generador SVG de etiqueta QR determinística (funciona 100% offline para impresión)
function generateOfflineQrSvg(text) {
  const size = 21;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const cells = [];
  const isFinder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let dark = false;
      if (isFinder(r, c)) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        dark = lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else {
        hash = Math.imul(hash ^ (r * 31 + c * 17), 2246822519);
        dark = (hash >>> 24) % 2 === 0;
      }
      if (dark) cells.push(`<rect x="${c}" y="${r}" width="1" height="1" fill="#0b1f33"/>`);
    }
  }
  return `<svg viewBox="0 0 ${size} ${size}" width="170" height="170" style="background:#fff;padding:8px;border:1px solid #cbd5e1;border-radius:6px;">${cells.join('')}</svg>`;
}

function verQR(codigo, nombre) {
  const port = window.location.port ? `:${window.location.port}` : '';
  const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const lanHost = isLocal && externasCache.lanIp && externasCache.lanIp !== '127.0.0.1'
    ? `http://${externasCache.lanIp}${port}`
    : window.location.origin;
  const reportUrl = `${lanHost}/?reportar=${encodeURIComponent(codigo)}`;
  const localSimUrl = `${window.location.origin}/?reportar=${encodeURIComponent(codigo)}`;
  const qrApiUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=8&data=${encodeURIComponent(reportUrl)}`;

  openModal(
    `Etiqueta QR — ${codigo}`,
    `<div class="qr-box">
      <strong>${codigo} — ${nombre}</strong>
      <div id="qr-img-wrap">
        <img src="${qrApiUrl}" width="180" height="180" alt="Código QR ${codigo}"
          style="background:#fff;padding:8px;border:1px solid #cbd5e1;border-radius:8px;"
          onerror="document.getElementById('qr-img-wrap').innerHTML = generateOfflineQrSvg('${reportUrl}')" />
      </div>
      <p class="muted">Código QR real generado con QRServer API (escaneable desde celular en la misma red Wi-Fi):</p>
      <code style="font-size:0.78rem;word-break:break-all;background:rgba(15,23,42,0.08);padding:6px 10px;border-radius:6px;">${reportUrl}</code>
      <div style="display:flex;gap:8px;margin-top:6px;">
        <a class="btn btn-danger btn-sm" href="${localSimUrl}">Simular escaneo móvil</a>
        <button class="btn btn-outline btn-sm" onclick="window.print()">Imprimir Etiqueta</button>
      </div>
    </div>`
  );
}

// ============================================================
// 3. MANTENIMIENTO PREVENTIVO (con descuento automático de repuestos)
// ============================================================
async function loadPlanes() {
  if (!maquinasCache.length) await loadMaquinas();
  const planes = await api('/api/planes');
  const tbody = document.getElementById('tabla-planes');
  tbody.innerHTML = planes
    .map((p) => {
      const prog =
        p.tipo_frecuencia === 'fecha'
          ? `Próxima: <strong>${p.proxima_fecha}</strong> (cada ${p.intervalo_dias} días)`
          : `A las <strong>${p.proximas_horas} h</strong> (actual: ${p.horas_uso} h)`;
      return `
        <tr>
          <td>${badge(p.alerta, p.alerta)}<br/><span class="muted">${p.detalle}</span></td>
          <td><strong>${p.maquina_codigo}</strong><br/><span class="muted">${p.maquina_nombre}</span></td>
          <td>${p.titulo}</td>
          <td>${prog}</td>
          <td>${p.ultimo_mantenimiento || 'Sin registro'}</td>
          <td>
            <button class="btn btn-success btn-sm" onclick="abrirModalCompletarPlan(${p.id}, '${p.maquina_codigo}', '${p.titulo.replace(/'/g, '')}')">Registrar realizado</button>
          </td>
        </tr>`;
    })
    .join('');
}

async function ensureRepuestosLoaded() {
  repuestosCache = await api('/api/repuestos');
}

function buildRepuestosOptionsHtml() {
  return (
    `<option value="">Ningún repuesto utilizado</option>` +
    repuestosCache
      .map(
        (r) =>
          `<option value="${r.id}" data-costo="${r.costo_unitario}" data-stock="${r.stock_actual}">${r.codigo} — ${r.nombre} (Stock: ${r.stock_actual} · S/ ${Number(r.costo_unitario).toFixed(2)})</option>`
      )
      .join('')
  );
}

function attachCostCalculator(formId) {
  const form = document.getElementById(formId);
  const update = () => {
    const sel = form.querySelector('[name="repuesto_id"]');
    const qty = Number(form.querySelector('[name="repuesto_cantidad"]').value) || 0;
    const base = Number(form.querySelector('[name="costo_estimado"]').value) || 0;
    const opt = sel.options[sel.selectedIndex];
    const unit = opt && opt.dataset.costo ? Number(opt.dataset.costo) : 0;
    const repTotal = sel.value ? qty * unit : 0;
    form.querySelector('.js-total-display').textContent = `S/ ${(base + repTotal).toFixed(2)}`;
  };
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
}

async function abrirModalCompletarPlan(planId, codigo, titulo) {
  await ensureRepuestosLoaded();
  openModal(
    `Registrar Preventivo — ${codigo}`,
    `<p class="muted" style="margin-bottom:12px;">Tarea: <strong>${titulo}</strong></p>
     <form id="form-completar-plan" class="form-stack">
       <label>
         Responsable técnico
         <input name="responsable" value="Luis Paredes (Técnico)" required />
       </label>
       <div class="form-grid">
         <label>
           Horas de intervención
           <input name="horas_parada" type="number" min="0" step="0.5" value="1" required />
         </label>
         <label>
           Costo mano de obra / otros (S/)
           <input name="costo_estimado" type="number" min="0" step="0.5" value="60" />
         </label>
       </div>
       <label>
         Repuesto consumido (descuento automático de inventario)
         <select name="repuesto_id">${buildRepuestosOptionsHtml()}</select>
       </label>
       <label>
         Cantidad de repuesto
         <input name="repuesto_cantidad" type="number" min="1" value="1" />
       </label>
       <label>
         Observación técnica (opcional)
         <input name="nota" placeholder="Ej. Equipo calibrado y operativo" />
       </label>
       <div class="cost-summary">
         <span>Costo total estimado (incl. repuesto):</span>
         <strong class="js-total-display">S/ 60.00</strong>
       </div>
       <div style="display:flex;gap:8px;justify-content:flex-end;">
         <button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button>
         <button type="submit" class="btn btn-success">Confirmar y Reprogramar</button>
       </div>
     </form>`
  );

  attachCostCalculator('form-completar-plan');
  document.getElementById('form-completar-plan').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api(`/api/planes/${planId}/completar`, {
      method: 'POST',
      body: JSON.stringify({
        responsable: fd.get('responsable'),
        horas_parada: Number(fd.get('horas_parada')) || 0,
        costo_estimado: Number(fd.get('costo_estimado')) || 0,
        repuesto_id: fd.get('repuesto_id') ? Number(fd.get('repuesto_id')) : null,
        repuesto_cantidad: Number(fd.get('repuesto_cantidad')) || 0,
        nota: fd.get('nota'),
      }),
    });
    closeModal();
    showToast('Preventivo registrado, reprogramado e inventario actualizado');
    loadPlanes();
  });
}

// ============================================================
// 4. FALLAS / INCIDENCIAS (con foto y cierre con repuestos)
// ============================================================
async function loadIncidencias() {
  if (!maquinasCache.length) await loadMaquinas();
  incidenciasCache = await api('/api/incidencias');
  renderIncidencias();
}

function renderIncidencias() {
  const filtro = document.getElementById('filtro-incidencias')?.value || 'todas';
  const rows =
    filtro === 'todas' ? incidenciasCache : incidenciasCache.filter((i) => i.estado === filtro);

  const container = document.getElementById('lista-incidencias');
  container.innerHTML = rows.length
    ? rows
        .map(
          (i) => `
        <div class="list-item">
          <div class="list-item-main">
            <div>
              ${badge(i.estado, i.estado)}
              ${badge(i.prioridad, i.prioridad)}
              <span class="muted">${i.tipo}</span>
            </div>
            <strong>${i.maquina_codigo} — ${i.maquina_nombre}</strong>
            <span>${i.descripcion}</span>
            <span class="muted">Reportó: ${i.reportado_por} · ${i.fecha_reporte} · Parada: ${i.horas_parada}h · S/ ${Number(i.costo_estimado).toFixed(2)}</span>
          </div>
          <div class="actions-cell">
            ${
              i.evidencia_foto
                ? `<button class="btn btn-outline btn-sm" onclick="verFoto('${i.evidencia_foto}', 'Evidencia — ${i.maquina_codigo}')">Ver foto</button>`
                : ''
            }
            ${
              i.estado === 'abierta'
                ? `<button class="btn btn-outline btn-sm" onclick="actualizarIncidencia(${i.id}, 'en_proceso')">Atender</button>`
                : ''
            }
            ${
              i.estado !== 'cerrada'
                ? `<button class="btn btn-success btn-sm" onclick="abrirModalCerrarOrden(${i.id}, '${i.maquina_codigo}')">Cerrar orden</button>`
                : ''
            }
          </div>
        </div>`
        )
        .join('')
    : '<p class="muted">No hay incidencias en esta categoría.</p>';
}

async function actualizarIncidencia(id, estado) {
  await api(`/api/incidencias/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ estado }),
  });
  showToast('Orden marcada en proceso');
  loadIncidencias();
}

async function abrirModalCerrarOrden(ordenId, codigo) {
  await ensureRepuestosLoaded();
  openModal(
    `Cerrar Orden #${ordenId} — ${codigo}`,
    `<form id="form-cerrar-orden" class="form-stack">
       <div class="form-grid">
         <label>
           Horas de parada total
           <input name="horas_parada" type="number" min="0" step="0.5" value="1.5" required />
         </label>
         <label>
           Costo mano de obra / servicio (S/)
           <input name="costo_estimado" type="number" min="0" step="0.5" value="80" />
         </label>
       </div>
       <label>
         Repuesto consumido (descuento automático de inventario)
         <select name="repuesto_id">${buildRepuestosOptionsHtml()}</select>
       </label>
       <label>
         Cantidad de repuesto
         <input name="repuesto_cantidad" type="number" min="1" value="1" />
       </label>
       <div class="cost-summary">
         <span>Costo total estimado de la orden:</span>
         <strong class="js-total-display">S/ 80.00</strong>
       </div>
       <div style="display:flex;gap:8px;justify-content:flex-end;">
         <button type="button" class="btn btn-outline" onclick="closeModal()">Cancelar</button>
         <button type="submit" class="btn btn-success">Cerrar Orden y Reactivar Máquina</button>
       </div>
     </form>`
  );

  attachCostCalculator('form-cerrar-orden');
  document.getElementById('form-cerrar-orden').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api(`/api/incidencias/${ordenId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        estado: 'cerrada',
        horas_parada: Number(fd.get('horas_parada')) || 0,
        costo_estimado: Number(fd.get('costo_estimado')) || 0,
        repuesto_id: fd.get('repuesto_id') ? Number(fd.get('repuesto_id')) : null,
        repuesto_cantidad: Number(fd.get('repuesto_cantidad')) || 0,
      }),
    });
    closeModal();
    showToast('Orden cerrada, stock actualizado y máquina reactivada');
    loadIncidencias();
  });
}

// ============================================================
// 5. INVENTARIO DE REPUESTOS
// ============================================================
async function loadRepuestos() {
  const [rows] = await Promise.all([api('/api/repuestos'), loadExternas(false)]);
  repuestosCache = rows;
  const tc = externasCache.tipoCambio.usdPen || 3.75;
  const tbody = document.getElementById('tabla-repuestos');
  tbody.innerHTML = repuestosCache
    .map((r) => {
      const critico = r.stock_actual <= r.stock_minimo;
      const pen = Number(r.costo_unitario) || 0;
      const usd = (pen / tc).toFixed(2);
      return `
        <tr>
          <td><strong>${r.codigo}</strong></td>
          <td>${r.nombre} ${critico ? badge('Stock bajo', 'alta') : ''}</td>
          <td><strong>${r.stock_actual}</strong> ${r.unidad}</td>
          <td>${r.stock_minimo}</td>
          <td>S/ ${pen.toFixed(2)} <span class="muted">(USD ${usd})</span></td>
          <td class="actions-cell">
            <button class="btn btn-outline btn-sm" onclick="moverStock(${r.id}, 'entrada')">+1 Entrada</button>
            <button class="btn btn-outline btn-sm" onclick="moverStock(${r.id}, 'salida')">-1 Salida</button>
          </td>
        </tr>`;
    })
    .join('');
}

async function moverStock(id, tipo) {
  await api(`/api/repuestos/${id}/movimiento`, {
    method: 'POST',
    body: JSON.stringify({ tipo, cantidad: 1 }),
  });
  showToast(tipo === 'entrada' ? 'Ingreso de stock registrado' : 'Salida de stock registrada');
  loadRepuestos();
}

// ============================================================
// MODAL, FILTROS Y FORMULARIOS
// ============================================================
function openModal(title, html) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = html;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

document.getElementById('modal-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.getElementById('buscar-maquina').addEventListener('input', renderTablaMaquinas);
document.getElementById('filtro-incidencias').addEventListener('change', renderIncidencias);

document.getElementById('falla-foto-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  const preview = document.getElementById('falla-foto-preview');
  if (!file) {
    fotoDataUrlActual = null;
    preview.classList.add('hidden');
    preview.innerHTML = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    fotoDataUrlActual = reader.result;
    preview.innerHTML = `<img src="${fotoDataUrlActual}" alt="Vista previa de falla" />`;
    preview.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
});

document.getElementById('plan-tipo-frecuencia').addEventListener('change', (e) => {
  const input = document.getElementById('plan-intervalo');
  if (e.target.value === 'fecha') {
    input.placeholder = 'Cada cuántos días';
    input.value = 30;
  } else {
    input.placeholder = 'Cada cuántas horas de uso';
    input.value = 200;
  }
});

document.getElementById('form-maquina').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/maquinas', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd)),
    });
    e.target.reset();
    showToast('Máquina registrada correctamente');
    loadMaquinas();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById('form-plan').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const tipo = fd.get('tipo_frecuencia');
  const intervalo = Number(fd.get('intervalo'));
  try {
    await api('/api/planes', {
      method: 'POST',
      body: JSON.stringify({
        maquina_id: Number(fd.get('maquina_id')),
        titulo: fd.get('titulo'),
        tipo_frecuencia: tipo,
        intervalo_dias: tipo === 'fecha' ? intervalo : null,
        intervalo_horas: tipo === 'horas' ? intervalo : null,
      }),
    });
    e.target.reset();
    showToast('Alerta preventiva programada');
    loadPlanes();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById('form-falla').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/incidencias', {
      method: 'POST',
      body: JSON.stringify({
        maquina_id: Number(fd.get('maquina_id')),
        reportado_por: fd.get('reportado_por'),
        prioridad: fd.get('prioridad'),
        descripcion: fd.get('descripcion'),
        detener_maquina: fd.get('prioridad') === 'alta',
        evidencia_foto: fotoDataUrlActual,
      }),
    });
    e.target.reset();
    fotoDataUrlActual = null;
    const preview = document.getElementById('falla-foto-preview');
    preview.classList.add('hidden');
    preview.innerHTML = '';
    showToast('Falla reportada al equipo de mantenimiento');
    loadIncidencias();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById('form-repuesto').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  try {
    await api('/api/repuestos', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd)),
    });
    e.target.reset();
    showToast('Repuesto agregado al inventario');
    loadRepuestos();
  } catch (err) {
    showToast(err.message);
  }
});

// Inicialización + soporte de deep-link QR (?reportar=MAQ-001)
(async function init() {
  await loadMaquinas();
  const params = new URLSearchParams(window.location.search);
  const codigoQR = params.get('reportar');
  if (codigoQR) {
    switchView('fallas');
    const found = maquinasCache.find((m) => m.codigo.toUpperCase() === codigoQR.toUpperCase());
    if (found) {
      document.getElementById('falla-maquina-select').value = found.id;
      showToast(`QR escaneado: ${found.codigo} — ${found.nombre}`);
    }
  } else {
    await loadDashboard();
  }
})();
