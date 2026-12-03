const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { URL } = require('node:url');
const { db, addDays } = require('./database/db');

// Caché en memoria (15 min) para APIs externas gratuitas con respaldo offline
const externalCache = {
  updatedAt: 0,
  data: null,
};

function getLocalLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getExternalInsights(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && externalCache.data && now - externalCache.updatedAt < 15 * 60 * 1000) {
    return externalCache.data;
  }

  const result = {
    tipoCambio: {
      usdPen: 3.75,
      fuente: 'Referencial offline',
      enVivo: false,
      actualizado: new Date().toISOString().slice(0, 10),
    },
    clima: {
      ciudad: 'Lima, Perú',
      temperatura: null,
      humedad: null,
      alertaHumedad: false,
      recomendacion: 'Sin conexión a Open-Meteo (modo local activo).',
      enVivo: false,
    },
    lanIp: getLocalLanIp(),
  };

  // 1. API Gratuita de Tipo de Cambio USD -> PEN (open.er-api.com)
  try {
    const fx = await fetchJsonWithTimeout('https://open.er-api.com/v6/latest/USD');
    if (fx && fx.rates && fx.rates.PEN) {
      result.tipoCambio = {
        usdPen: Number(Number(fx.rates.PEN).toFixed(3)),
        fuente: 'Open Exchange Rates',
        enVivo: true,
        actualizado: (fx.time_last_update_utc || '').slice(0, 16) || new Date().toISOString().slice(0, 10),
      };
    }
  } catch {
    // Mantiene valor referencial offline
  }

  // 2. API Gratuita de Clima y Humedad en Planta (Open-Meteo - Lima)
  try {
    const meteo = await fetchJsonWithTimeout(
      'https://api.open-meteo.com/v1/forecast?latitude=-12.0464&longitude=-77.0428&current=temperature_2m,relative_humidity_2m&timezone=America/Lima'
    );
    if (meteo && meteo.current) {
      const temp = Number(meteo.current.temperature_2m);
      const hum = Number(meteo.current.relative_humidity_2m);
      const alerta = hum >= 80;
      result.clima = {
        ciudad: 'Lima, Perú',
        temperatura: temp,
        humedad: hum,
        alertaHumedad: alerta,
        recomendacion: alerta
          ? 'Humedad alta (>= 80%): purgar condensado de compresores y revisar riesgo de oxidación.'
          : 'Condiciones ambientales estables para operación de maquinaria.',
        enVivo: true,
      };
    }
  } catch {
    // Mantiene fallback offline
  }

  externalCache.data = result;
  externalCache.updatedAt = now;
  return result;
}

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildWorksheetXml(name, headers, rows, widths = []) {
  const colsXml = headers
    .map((_, idx) => `<Column ss:Width="${widths[idx] || 110}"/>`)
    .join('');
  const headerCells = headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`)
    .join('');
  const bodyRows = rows
    .map((row) => {
      const cells = row
        .map((cell) => {
          const isNum = typeof cell === 'number' && Number.isFinite(cell);
          return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${xmlEscape(cell)}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('\n');

  return `<Worksheet ss:Name="${xmlEscape(name)}"><Table>${colsXml}<Row>${headerCells}</Row>\n${bodyRows}</Table></Worksheet>`;
}

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function saveBase64Image(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const fileName = `evidencia-${Date.now()}-${Math.floor(Math.random() * 1000)}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, fileName);
  fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
  return `/uploads/${fileName}`;
}

function consumirRepuestoEnOrden(repuestoId, cantidad, ordenId, nota) {
  const rId = Number(repuestoId);
  const qty = Math.max(0, Number(cantidad) || 0);
  if (!rId || qty <= 0) return 0;

  const rep = db.prepare('SELECT * FROM repuestos WHERE id = ?').get(rId);
  if (!rep) return 0;

  const nuevoStock = Math.max(0, rep.stock_actual - qty);
  db.prepare('UPDATE repuestos SET stock_actual = ? WHERE id = ?').run(nuevoStock, rId);
  db.prepare(
    'INSERT INTO movimientos_repuesto (repuesto_id, orden_id, tipo, cantidad, nota) VALUES (?, ?, ?, ?, ?)'
  ).run(rId, ordenId || null, 'salida', qty, nota || 'Consumo en orden de mantenimiento');

  return Number((qty * (Number(rep.costo_unitario) || 0)).toFixed(2));
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 6e6) {
        reject(new Error('Archivo o solicitud demasiado grande (máx. 5 MB)'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function evaluatePlanStatus(plan) {
  const todayStr = new Date().toISOString().slice(0, 10);
  if (plan.tipo_frecuencia === 'fecha' && plan.proxima_fecha) {
    const diffMs = new Date(plan.proxima_fecha) - new Date(todayStr);
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return { alerta: 'vencido', detalle: `Vencido hace ${Math.abs(diffDays)} día(s)` };
    if (diffDays <= 7) return { alerta: 'proximo', detalle: diffDays === 0 ? 'Vence hoy' : `En ${diffDays} día(s)` };
    return { alerta: 'al_dia', detalle: `En ${diffDays} días` };
  }
  if (plan.tipo_frecuencia === 'horas' && plan.proximas_horas != null) {
    const remaining = Number((plan.proximas_horas - plan.horas_uso).toFixed(1));
    if (remaining <= 0) return { alerta: 'vencido', detalle: `Excedido por ${Math.abs(remaining)} h` };
    if (remaining <= 50) return { alerta: 'proximo', detalle: `Faltan ${remaining} h de uso` };
    return { alerta: 'al_dia', detalle: `Faltan ${remaining} h de uso` };
  }
  return { alerta: 'al_dia', detalle: 'Programado' };
}

function getPlanesConEstado() {
  const rows = db
    .prepare(`
      SELECT p.*, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre, m.horas_uso, m.estado AS maquina_estado
      FROM planes_mantenimiento p
      JOIN maquinas m ON m.id = p.maquina_id
      ORDER BY p.id DESC
    `)
    .all();

  const orderWeight = { vencido: 0, proximo: 1, al_dia: 2 };
  return rows
    .map((r) => ({ ...r, ...evaluatePlanStatus(r) }))
    .sort((a, b) => orderWeight[a.alerta] - orderWeight[b.alerta]);
}

function csvEscape(val) {
  if (val == null) return '';
  const str = String(val).replace(/"/g, '""');
  return `"${str}"`;
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method;

  // GET /api/dashboard
  if (method === 'GET' && pathname === '/api/dashboard') {
    const empresa = db.prepare('SELECT * FROM empresas LIMIT 1').get();
    const maquinas = db.prepare('SELECT * FROM maquinas').all();
    const incidencias = db.prepare(`
      SELECT i.*, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre
      FROM incidencias_ordenes i
      JOIN maquinas m ON m.id = i.maquina_id
      ORDER BY i.fecha_reporte DESC
    `).all();
    const planes = getPlanesConEstado();
    const repuestosBajos = db
      .prepare('SELECT * FROM repuestos WHERE stock_actual <= stock_minimo ORDER BY stock_actual ASC')
      .all();

    const activas = maquinas.filter((m) => m.estado === 'activa').length;
    const enMantenimiento = maquinas.filter((m) => m.estado === 'mantenimiento').length;
    const detenidas = maquinas.filter((m) => m.estado === 'detenida').length;
    const disponibilidad = maquinas.length ? Math.round((activas / maquinas.length) * 100) : 100;

    const incidenciasAbiertas = incidencias.filter((i) => i.estado !== 'cerrada');
    const horasParadaTotal = Number(
      incidencias.reduce((acc, i) => acc + (Number(i.horas_parada) || 0), 0).toFixed(1)
    );
    const costoTotal = Number(
      incidencias.reduce((acc, i) => acc + (Number(i.costo_estimado) || 0), 0).toFixed(2)
    );
    const planesAlertas = planes.filter((p) => p.alerta !== 'al_dia');
    const cumplimientoPreventivo = planes.length
      ? Math.round((planes.filter((p) => p.alerta !== 'vencido').length / planes.length) * 100)
      : 100;

    const correctivas = incidencias.filter((i) => i.tipo === 'correctivo');
    const mttr = correctivas.length
      ? Number(
          (
            correctivas.reduce((acc, i) => acc + (Number(i.horas_parada) || 0), 0) /
            correctivas.length
          ).toFixed(1)
        )
      : 0;

    const porMaquina = db
      .prepare(`
        SELECT
          m.id,
          m.codigo,
          m.nombre,
          m.estado,
          COUNT(i.id) AS total_eventos,
          COALESCE(SUM(i.horas_parada), 0) AS horas_parada,
          COALESCE(SUM(i.costo_estimado), 0) AS costo_total
        FROM maquinas m
        LEFT JOIN incidencias_ordenes i ON i.maquina_id = m.id
        GROUP BY m.id
        ORDER BY horas_parada DESC, costo_total DESC
      `)
      .all();

    return sendJson(res, 200, {
      empresa,
      kpis: {
        totalMaquinas: maquinas.length,
        activas,
        enMantenimiento,
        detenidas,
        disponibilidad,
        incidenciasAbiertas: incidenciasAbiertas.length,
        alertasPreventivas: planesAlertas.length,
        repuestosCriticos: repuestosBajos.length,
        horasParadaTotal,
        costoTotal,
        cumplimientoPreventivo,
        mttr,
      },
      porMaquina,
      alertasPreventivas: planesAlertas.slice(0, 6),
      incidenciasRecientes: incidencias.slice(0, 6),
      repuestosBajos,
    });
  }

  // GET /api/maquinas
  if (method === 'GET' && pathname === '/api/maquinas') {
    const maquinas = db.prepare(`
      SELECT m.*,
        (SELECT COUNT(*) FROM incidencias_ordenes i WHERE i.maquina_id = m.id AND i.estado != 'cerrada') AS incidencias_abiertas,
        (SELECT COUNT(*) FROM incidencias_ordenes i WHERE i.maquina_id = m.id) AS total_registros
      FROM maquinas m
      ORDER BY m.codigo ASC
    `).all();
    return sendJson(res, 200, maquinas);
  }

  // POST /api/maquinas
  if (method === 'POST' && pathname === '/api/maquinas') {
    const body = await readBody(req);
    if (!body.codigo || !body.nombre) {
      return sendJson(res, 400, { error: 'El código y el nombre de la máquina son obligatorios.' });
    }
    const empresa = db.prepare('SELECT id FROM empresas LIMIT 1').get();
    try {
      const info = db
        .prepare(`
          INSERT INTO maquinas (empresa_id, codigo, nombre, marca_modelo, area, estado, horas_uso, fecha_adquisicion)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          empresa.id,
          String(body.codigo).trim().toUpperCase(),
          String(body.nombre).trim(),
          body.marca_modelo || '',
          body.area || 'Producción',
          body.estado || 'activa',
          Number(body.horas_uso) || 0,
          body.fecha_adquisicion || new Date().toISOString().slice(0, 10)
        );
      const created = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, created);
    } catch (err) {
      return sendJson(res, 400, { error: 'No se pudo registrar la máquina (verifica que el código no esté duplicado).' });
    }
  }

  // PATCH /api/maquinas/:id
  const maqMatch = pathname.match(/^\/api\/maquinas\/(\d+)$/);
  if (method === 'PATCH' && maqMatch) {
    const id = Number(maqMatch[1]);
    const body = await readBody(req);
    const current = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(id);
    if (!current) return sendJson(res, 404, { error: 'Máquina no encontrada' });

    const estado = body.estado || current.estado;
    const horasUso = body.horas_uso != null ? Number(body.horas_uso) : current.horas_uso;
    db.prepare('UPDATE maquinas SET estado = ?, horas_uso = ? WHERE id = ?').run(estado, horasUso, id);
    const updated = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(id);
    return sendJson(res, 200, updated);
  }

  // GET /api/maquinas/:id/historial
  const histMatch = pathname.match(/^\/api\/maquinas\/(\d+)\/historial$/);
  if (method === 'GET' && histMatch) {
    const id = Number(histMatch[1]);
    const maquina = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(id);
    if (!maquina) return sendJson(res, 404, { error: 'Máquina no encontrada' });
    const historial = db
      .prepare('SELECT * FROM incidencias_ordenes WHERE maquina_id = ? ORDER BY fecha_reporte DESC')
      .all(id);
    const planes = getPlanesConEstado().filter((p) => p.maquina_id === id);
    return sendJson(res, 200, { maquina, historial, planes });
  }

  // GET /api/planes
  if (method === 'GET' && pathname === '/api/planes') {
    return sendJson(res, 200, getPlanesConEstado());
  }

  // POST /api/planes
  if (method === 'POST' && pathname === '/api/planes') {
    const body = await readBody(req);
    if (!body.maquina_id || !body.titulo || !body.tipo_frecuencia) {
      return sendJson(res, 400, { error: 'Máquina, título y tipo de frecuencia son obligatorios.' });
    }
    const maq = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(Number(body.maquina_id));
    if (!maq) return sendJson(res, 404, { error: 'Máquina no encontrada.' });

    let intervaloDias = null;
    let proximaFecha = null;
    let intervaloHoras = null;
    let proximasHoras = null;

    if (body.tipo_frecuencia === 'fecha') {
      intervaloDias = Math.max(1, Number(body.intervalo_dias) || 30);
      proximaFecha = body.proxima_fecha || addDays(new Date(), intervaloDias);
    } else {
      intervaloHoras = Math.max(1, Number(body.intervalo_horas) || 200);
      proximasHoras = body.proximas_horas ? Number(body.proximas_horas) : maq.horas_uso + intervaloHoras;
    }

    const info = db
      .prepare(`
        INSERT INTO planes_mantenimiento
          (maquina_id, titulo, tipo_frecuencia, intervalo_dias, intervalo_horas, proxima_fecha, proximas_horas)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(maq.id, body.titulo.trim(), body.tipo_frecuencia, intervaloDias, intervaloHoras, proximaFecha, proximasHoras);

    return sendJson(res, 201, { id: info.lastInsertRowid });
  }

  // POST /api/planes/:id/completar
  const planDoneMatch = pathname.match(/^\/api\/planes\/(\d+)\/completar$/);
  if (method === 'POST' && planDoneMatch) {
    const id = Number(planDoneMatch[1]);
    const body = await readBody(req);
    const plan = db
      .prepare(`
        SELECT p.*, m.horas_uso
        FROM planes_mantenimiento p
        JOIN maquinas m ON m.id = p.maquina_id
        WHERE p.id = ?
      `)
      .get(id);
    if (!plan) return sendJson(res, 404, { error: 'Plan no encontrado' });

    const todayStr = new Date().toISOString().slice(0, 10);
    const nuevaFecha =
      plan.tipo_frecuencia === 'fecha' ? addDays(new Date(), plan.intervalo_dias || 30) : plan.proxima_fecha;
    const nuevasHoras =
      plan.tipo_frecuencia === 'horas' ? plan.horas_uso + (plan.intervalo_horas || 200) : plan.proximas_horas;

    db.prepare(`
      UPDATE planes_mantenimiento
      SET ultimo_mantenimiento = ?, proxima_fecha = ?, proximas_horas = ?
      WHERE id = ?
    `).run(todayStr, nuevaFecha, nuevasHoras, id);

    // Registrar en historial
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const costoBase = Number(body.costo_estimado) || 0;
    const ordenInfo = db.prepare(`
      INSERT INTO incidencias_ordenes
        (maquina_id, reportado_por, tipo, prioridad, estado, descripcion, horas_parada, costo_estimado, fecha_reporte, fecha_cierre)
      VALUES (?, ?, 'preventivo', 'baja', 'cerrada', ?, ?, ?, ?, ?)
    `).run(
      plan.maquina_id,
      body.responsable || 'Técnico de Taller',
      `Preventivo completado: ${plan.titulo}${body.nota ? ' — ' + body.nota : ''}`,
      Number(body.horas_parada) || 1,
      costoBase,
      nowStr,
      nowStr
    );

    const ordenId = ordenInfo.lastInsertRowid;
    const costoRepuesto = consumirRepuestoEnOrden(
      body.repuesto_id,
      body.repuesto_cantidad,
      ordenId,
      `Preventivo: ${plan.titulo}`
    );
    if (costoRepuesto > 0) {
      db.prepare('UPDATE incidencias_ordenes SET costo_estimado = ? WHERE id = ?').run(
        Number((costoBase + costoRepuesto).toFixed(2)),
        ordenId
      );
    }

    // Asegurar máquina activa si estaba en mantenimiento
    db.prepare("UPDATE maquinas SET estado = 'activa' WHERE id = ? AND estado = 'mantenimiento'").run(plan.maquina_id);

    return sendJson(res, 200, {
      ok: true,
      proxima_fecha: nuevaFecha,
      proximas_horas: nuevasHoras,
      costo_repuesto: costoRepuesto,
    });
  }

  // GET /api/incidencias
  if (method === 'GET' && pathname === '/api/incidencias') {
    const rows = db.prepare(`
      SELECT i.*, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre, m.area AS maquina_area
      FROM incidencias_ordenes i
      JOIN maquinas m ON m.id = i.maquina_id
      ORDER BY
        CASE i.estado WHEN 'abierta' THEN 0 WHEN 'en_proceso' THEN 1 ELSE 2 END,
        i.fecha_reporte DESC
    `).all();
    return sendJson(res, 200, rows);
  }

  // POST /api/incidencias
  if (method === 'POST' && pathname === '/api/incidencias') {
    const body = await readBody(req);
    if (!body.maquina_id || !body.descripcion) {
      return sendJson(res, 400, { error: 'Selecciona una máquina y describe la falla.' });
    }
    const maq = db.prepare('SELECT * FROM maquinas WHERE id = ?').get(Number(body.maquina_id));
    if (!maq) return sendJson(res, 404, { error: 'Máquina no encontrada.' });

    const prioridad = ['baja', 'media', 'alta'].includes(body.prioridad) ? body.prioridad : 'media';
    const tipo = body.tipo === 'preventivo' ? 'preventivo' : 'correctivo';
    const fotoUrl = saveBase64Image(body.evidencia_foto);

    const info = db
      .prepare(`
        INSERT INTO incidencias_ordenes
          (maquina_id, reportado_por, tipo, prioridad, estado, descripcion, horas_parada, costo_estimado, evidencia_foto)
        VALUES (?, ?, ?, ?, 'abierta', ?, ?, ?, ?)
      `)
      .run(
        maq.id,
        (body.reportado_por || 'Operario de Planta').trim(),
        tipo,
        prioridad,
        body.descripcion.trim(),
        Number(body.horas_parada) || 0,
        Number(body.costo_estimado) || 0,
        fotoUrl
      );

    if (body.detener_maquina || prioridad === 'alta') {
      db.prepare("UPDATE maquinas SET estado = 'detenida' WHERE id = ?").run(maq.id);
    }

    return sendJson(res, 201, { id: info.lastInsertRowid, evidencia_foto: fotoUrl });
  }

  // PATCH /api/incidencias/:id
  const incMatch = pathname.match(/^\/api\/incidencias\/(\d+)$/);
  if (method === 'PATCH' && incMatch) {
    const id = Number(incMatch[1]);
    const body = await readBody(req);
    const current = db.prepare('SELECT * FROM incidencias_ordenes WHERE id = ?').get(id);
    if (!current) return sendJson(res, 404, { error: 'Incidencia no encontrada' });

    const nuevoEstado = ['abierta', 'en_proceso', 'cerrada'].includes(body.estado) ? body.estado : current.estado;
    const horasParada = body.horas_parada != null ? Number(body.horas_parada) : current.horas_parada;
    const costoBase = body.costo_estimado != null ? Number(body.costo_estimado) : current.costo_estimado;
    const fechaCierre =
      nuevoEstado === 'cerrada' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : current.fecha_cierre;

    const costoRepuesto =
      nuevoEstado === 'cerrada'
        ? consumirRepuestoEnOrden(body.repuesto_id, body.repuesto_cantidad, id, `Cierre de orden #${id}`)
        : 0;
    const costoFinal = Number((costoBase + costoRepuesto).toFixed(2));

    db.prepare(`
      UPDATE incidencias_ordenes
      SET estado = ?, horas_parada = ?, costo_estimado = ?, fecha_cierre = ?
      WHERE id = ?
    `).run(nuevoEstado, horasParada, costoFinal, fechaCierre, id);

    if (nuevoEstado === 'en_proceso') {
      db.prepare("UPDATE maquinas SET estado = 'mantenimiento' WHERE id = ?").run(current.maquina_id);
    } else if (nuevoEstado === 'cerrada') {
      const otrasAbiertas = db
        .prepare("SELECT COUNT(*) AS c FROM incidencias_ordenes WHERE maquina_id = ? AND estado != 'cerrada'")
        .get(current.maquina_id).c;
      if (otrasAbiertas === 0) {
        db.prepare("UPDATE maquinas SET estado = 'activa' WHERE id = ?").run(current.maquina_id);
      }
    }

    return sendJson(res, 200, { ok: true });
  }

  // GET /api/repuestos
  if (method === 'GET' && pathname === '/api/repuestos') {
    const rows = db
      .prepare('SELECT * FROM repuestos ORDER BY (stock_actual <= stock_minimo) DESC, nombre ASC')
      .all();
    return sendJson(res, 200, rows);
  }

  // POST /api/repuestos
  if (method === 'POST' && pathname === '/api/repuestos') {
    const body = await readBody(req);
    if (!body.codigo || !body.nombre) {
      return sendJson(res, 400, { error: 'Código y nombre del repuesto son obligatorios.' });
    }
    const empresa = db.prepare('SELECT id FROM empresas LIMIT 1').get();
    try {
      const info = db
        .prepare(`
          INSERT INTO repuestos (empresa_id, codigo, nombre, unidad, stock_actual, stock_minimo, costo_unitario)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          empresa.id,
          body.codigo.trim().toUpperCase(),
          body.nombre.trim(),
          body.unidad || 'unidad',
          Number(body.stock_actual) || 0,
          Number(body.stock_minimo) || 2,
          Number(body.costo_unitario) || 0
        );
      return sendJson(res, 201, { id: info.lastInsertRowid });
    } catch {
      return sendJson(res, 400, { error: 'Código de repuesto duplicado.' });
    }
  }

  // POST /api/repuestos/:id/movimiento
  const repMovMatch = pathname.match(/^\/api\/repuestos\/(\d+)\/movimiento$/);
  if (method === 'POST' && repMovMatch) {
    const id = Number(repMovMatch[1]);
    const body = await readBody(req);
    const rep = db.prepare('SELECT * FROM repuestos WHERE id = ?').get(id);
    if (!rep) return sendJson(res, 404, { error: 'Repuesto no encontrado' });

    const cantidad = Math.max(1, Number(body.cantidad) || 1);
    const tipo = body.tipo === 'entrada' ? 'entrada' : 'salida';
    const nuevoStock = tipo === 'entrada' ? rep.stock_actual + cantidad : Math.max(0, rep.stock_actual - cantidad);

    db.prepare('UPDATE repuestos SET stock_actual = ? WHERE id = ?').run(nuevoStock, id);
    db.prepare('INSERT INTO movimientos_repuesto (repuesto_id, tipo, cantidad, nota) VALUES (?, ?, ?, ?)').run(
      id,
      tipo,
      cantidad,
      body.nota || (tipo === 'entrada' ? 'Reposición de stock' : 'Consumo en taller')
    );
    return sendJson(res, 200, { ok: true, stock_actual: nuevoStock });
  }

  // GET /api/externas (Tipo de cambio USD/PEN + Clima/Humedad Lima + IP local para QR)
  if (method === 'GET' && pathname === '/api/externas') {
    const force = url.searchParams.get('refresh') === '1';
    const data = await getExternalInsights(force);
    return sendJson(res, 200, data);
  }

  // GET /api/reportes/excel (Libro Excel real .xls SpreadsheetML con 3 hojas: Incidencias, Maquinas, Inventario)
  if (method === 'GET' && pathname === '/api/reportes/excel') {
    const incidencias = db.prepare(`
      SELECT i.id, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre, i.tipo, i.prioridad,
             i.estado, i.reportado_por, i.descripcion, i.horas_parada, i.costo_estimado,
             i.fecha_reporte, i.fecha_cierre
      FROM incidencias_ordenes i
      JOIN maquinas m ON m.id = i.maquina_id
      ORDER BY i.id ASC
    `).all();
    const maquinas = db.prepare('SELECT codigo, nombre, marca_modelo, area, estado, horas_uso, fecha_adquisicion FROM maquinas ORDER BY codigo').all();
    const repuestos = db.prepare('SELECT codigo, nombre, unidad, stock_actual, stock_minimo, costo_unitario FROM repuestos ORDER BY codigo').all();

    const wsInc = buildWorksheetXml(
      'Incidencias',
      ['ID', 'Código Máquina', 'Máquina', 'Tipo', 'Prioridad', 'Estado', 'Reportado Por', 'Descripción', 'Horas Parada', 'Costo (S/)', 'Fecha Reporte', 'Fecha Cierre'],
      incidencias.map((r) => [
        Number(r.id), r.maquina_codigo, r.maquina_nombre, r.tipo, r.prioridad, r.estado,
        r.reportado_por || '', r.descripcion, Number(r.horas_parada) || 0, Number(r.costo_estimado) || 0,
        r.fecha_reporte, r.fecha_cierre || '',
      ]),
      [45, 95, 165, 85, 75, 85, 145, 280, 85, 85, 130, 130]
    );
    const wsMaq = buildWorksheetXml(
      'Maquinas',
      ['Código', 'Nombre', 'Marca / Modelo', 'Área', 'Estado', 'Horas de Uso', 'Fecha Adquisición'],
      maquinas.map((m) => [
        m.codigo, m.nombre, m.marca_modelo || '', m.area || '', m.estado, Number(m.horas_uso) || 0, m.fecha_adquisicion || '',
      ]),
      [85, 180, 150, 130, 100, 90, 115]
    );
    const wsRep = buildWorksheetXml(
      'Inventario',
      ['Código', 'Repuesto', 'Unidad', 'Stock Actual', 'Stock Mínimo', 'Costo Unitario (S/)', 'Valor Total (S/)'],
      repuestos.map((r) => [
        r.codigo, r.nombre, r.unidad, Number(r.stock_actual) || 0, Number(r.stock_minimo) || 0,
        Number(r.costo_unitario) || 0, Number(((Number(r.stock_actual) || 0) * (Number(r.costo_unitario) || 0)).toFixed(2)),
      ]),
      [85, 220, 80, 90, 90, 115, 110]
    );

    const workbook = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Header">
      <Font ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#1B4965" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${wsInc}
  ${wsMaq}
  ${wsRep}
</Workbook>`;

    res.writeHead(200, {
      'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
      'Content-Disposition': 'attachment; filename="reporte-ceroparada.xls"',
    });
    return res.end(workbook);
  }

  // GET /api/reportes/csv
  if (method === 'GET' && pathname === '/api/reportes/csv') {
    const rows = db.prepare(`
      SELECT
        i.id,
        m.codigo AS maquina_codigo,
        m.nombre AS maquina_nombre,
        i.tipo,
        i.prioridad,
        i.estado,
        i.reportado_por,
        i.descripcion,
        i.horas_parada,
        i.costo_estimado,
        i.fecha_reporte,
        i.fecha_cierre
      FROM incidencias_ordenes i
      JOIN maquinas m ON m.id = i.maquina_id
      ORDER BY i.id ASC
    `).all();

    const headers = [
      'ID',
      'Codigo Maquina',
      'Maquina',
      'Tipo',
      'Prioridad',
      'Estado',
      'Reportado Por',
      'Descripcion',
      'Horas Parada',
      'Costo Estimado (S/)',
      'Fecha Reporte',
      'Fecha Cierre',
    ];
    const lines = [
      headers.join(';'),
      ...rows.map((r) =>
        [
          r.id,
          r.maquina_codigo,
          r.maquina_nombre,
          r.tipo,
          r.prioridad,
          r.estado,
          r.reportado_por,
          r.descripcion,
          r.horas_parada,
          r.costo_estimado,
          r.fecha_reporte,
          r.fecha_cierre || '',
        ]
          .map(csvEscape)
          .join(';')
      ),
    ];

    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="reporte-ceroparada.csv"',
    });
    // BOM UTF-8 para abrir tildes correctamente en Excel
    return res.end('\uFEFF' + lines.join('\r\n'));
  }

  return sendJson(res, 404, { error: 'Endpoint no encontrado' });
}

function serveStatic(res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Acceso denegado');
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Archivo no encontrado');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

function startServer(port = PORT) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, `http://${req.headers.host}`);
        if (url.pathname.startsWith('/api/')) {
          return await handleApi(req, res, url);
        }
        serveStatic(res, url.pathname);
      } catch (err) {
        console.error(err);
        sendJson(res, 500, { error: err.message || 'Error interno del servidor' });
      }
    });

    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`CeroParada (ODS 9) ejecutándose en http://localhost:${actualPort}`);
      resolve({ server, port: actualPort });
    });
  });
}

if (require.main === module) {
  startServer(PORT);
}

module.exports = { startServer, evaluatePlanStatus, csvEscape, xmlEscape, saveBase64Image };
