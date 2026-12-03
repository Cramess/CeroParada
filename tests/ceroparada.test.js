// Pruebas unitarias y de integración de CeroParada
// Ejecutar con: npm.cmd test   (usa una base de datos temporal aislada)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Base de datos temporal: nunca toca los datos reales del taller
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ceroparada-test-'));
process.env.CERO_DB_PATH = path.join(TMP_DIR, 'test.sqlite');

const { startServer, evaluatePlanStatus, csvEscape, xmlEscape, saveBase64Image } = require('../server');
const { db } = require('../database/db');

const PNG_1x1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const createdFiles = [];

let server;
let BASE;

async function req(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

function today(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

before(async () => {
  const started = await startServer(0);
  server = started.server;
  BASE = `http://127.0.0.1:${started.port}`;
});

after(() => {
  server.close();
  for (const f of createdFiles) {
    try { fs.unlinkSync(f); } catch {}
  }
  try { db.close(); } catch {}
  try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

// ===========================================================================
// 1. PRUEBAS UNITARIAS (funciones puras)
// ===========================================================================
describe('Unitarias: evaluatePlanStatus (alertas preventivas)', () => {
  test('plan por fecha vencido', () => {
    const r = evaluatePlanStatus({ tipo_frecuencia: 'fecha', proxima_fecha: today(-3) });
    assert.equal(r.alerta, 'vencido');
    assert.match(r.detalle, /Vencido hace 3/);
  });

  test('plan por fecha que vence hoy es "proximo"', () => {
    const r = evaluatePlanStatus({ tipo_frecuencia: 'fecha', proxima_fecha: today(0) });
    assert.equal(r.alerta, 'proximo');
    assert.equal(r.detalle, 'Vence hoy');
  });

  test('plan por fecha dentro de 7 días es "proximo"', () => {
    assert.equal(evaluatePlanStatus({ tipo_frecuencia: 'fecha', proxima_fecha: today(5) }).alerta, 'proximo');
  });

  test('plan por fecha lejano está "al_dia"', () => {
    assert.equal(evaluatePlanStatus({ tipo_frecuencia: 'fecha', proxima_fecha: today(30) }).alerta, 'al_dia');
  });

  test('plan por horas excedido', () => {
    const r = evaluatePlanStatus({ tipo_frecuencia: 'horas', proximas_horas: 950, horas_uso: 980 });
    assert.equal(r.alerta, 'vencido');
    assert.match(r.detalle, /Excedido por 30/);
  });

  test('plan por horas con <= 50 h restantes es "proximo"', () => {
    assert.equal(evaluatePlanStatus({ tipo_frecuencia: 'horas', proximas_horas: 1450, horas_uso: 1420 }).alerta, 'proximo');
  });

  test('plan por horas con margen amplio está "al_dia"', () => {
    assert.equal(evaluatePlanStatus({ tipo_frecuencia: 'horas', proximas_horas: 2000, horas_uso: 1000 }).alerta, 'al_dia');
  });
});

describe('Unitarias: escapado para reportes', () => {
  test('csvEscape envuelve en comillas y duplica comillas internas', () => {
    assert.equal(csvEscape('Hola "mundo"'), '"Hola ""mundo"""');
    assert.equal(csvEscape(null), '');
    assert.equal(csvEscape(12.5), '"12.5"');
  });

  test('xmlEscape neutraliza caracteres especiales para Excel', () => {
    assert.equal(xmlEscape('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
    assert.equal(xmlEscape(undefined), '');
  });
});

describe('Unitarias: saveBase64Image (evidencias)', () => {
  test('guarda una imagen PNG válida y devuelve su URL pública', () => {
    const url = saveBase64Image(PNG_1x1);
    assert.match(url, /^\/uploads\/evidencia-.*\.png$/);
    const full = path.join(__dirname, '..', 'public', url);
    createdFiles.push(full);
    assert.ok(fs.existsSync(full));
  });

  test('rechaza datos que no son imagen', () => {
    assert.equal(saveBase64Image('data:text/plain;base64,SGVsbG8='), null);
    assert.equal(saveBase64Image('no-es-base64'), null);
    assert.equal(saveBase64Image(null), null);
  });
});

// ===========================================================================
// 2. PRUEBAS DE INTEGRACIÓN (API REST + base de datos)
// ===========================================================================
describe('API: Dashboard', () => {
  test('GET /api/dashboard devuelve KPIs coherentes con los datos semilla', async () => {
    const { status, data } = await req('GET', '/api/dashboard');
    assert.equal(status, 200);
    assert.equal(data.empresa.nombre, 'Taller Metalmecánico Andino S.A.C.');
    const k = data.kpis;
    assert.equal(k.totalMaquinas, 5);
    assert.equal(k.activas + k.enMantenimiento + k.detenidas, k.totalMaquinas);
    assert.equal(k.disponibilidad, Math.round((k.activas / k.totalMaquinas) * 100));
    assert.ok(k.mttr >= 0);
    assert.equal(data.porMaquina.length, 5);
    assert.ok(Array.isArray(data.repuestosBajos));
  });
});

describe('API: Máquinas', () => {
  let nuevaId;

  test('lista las máquinas ordenadas por código', async () => {
    const { status, data } = await req('GET', '/api/maquinas');
    assert.equal(status, 200);
    const codigos = data.map((m) => m.codigo);
    assert.deepEqual(codigos, [...codigos].sort());
  });

  test('registra una máquina nueva (código en mayúsculas)', async () => {
    const { status, data } = await req('POST', '/api/maquinas', {
      codigo: 'maq-900', nombre: 'Taladro de Columna', area: 'Mecanizado', horas_uso: 10,
    });
    assert.equal(status, 201);
    assert.equal(data.codigo, 'MAQ-900');
    assert.equal(data.estado, 'activa');
    nuevaId = data.id;
  });

  test('rechaza código duplicado', async () => {
    const { status } = await req('POST', '/api/maquinas', { codigo: 'MAQ-900', nombre: 'Duplicada' });
    assert.equal(status, 400);
  });

  test('rechaza máquina sin nombre', async () => {
    const { status } = await req('POST', '/api/maquinas', { codigo: 'MAQ-901' });
    assert.equal(status, 400);
  });

  test('actualiza horas de uso (+8h)', async () => {
    const { status, data } = await req('PATCH', `/api/maquinas/${nuevaId}`, { horas_uso: 18 });
    assert.equal(status, 200);
    assert.equal(data.horas_uso, 18);
  });

  test('devuelve historial de la máquina', async () => {
    const { status, data } = await req('GET', `/api/maquinas/${nuevaId}/historial`);
    assert.equal(status, 200);
    assert.equal(data.maquina.codigo, 'MAQ-900');
    assert.ok(Array.isArray(data.historial));
  });

  test('404 para máquina inexistente', async () => {
    assert.equal((await req('PATCH', '/api/maquinas/99999', { horas_uso: 1 })).status, 404);
    assert.equal((await req('GET', '/api/maquinas/99999/historial')).status, 404);
  });
});

describe('API: Mantenimiento preventivo', () => {
  test('lista planes ordenados por urgencia (vencidos primero)', async () => {
    const { data } = await req('GET', '/api/planes');
    const peso = { vencido: 0, proximo: 1, al_dia: 2 };
    for (let i = 1; i < data.length; i++) {
      assert.ok(peso[data[i - 1].alerta] <= peso[data[i].alerta]);
    }
  });

  test('crea plan por fecha y calcula próxima fecha', async () => {
    const { status } = await req('POST', '/api/planes', {
      maquina_id: 1, titulo: 'Plan prueba fecha', tipo_frecuencia: 'fecha', intervalo_dias: 15,
    });
    assert.equal(status, 201);
    const plan = db.prepare("SELECT * FROM planes_mantenimiento WHERE titulo = 'Plan prueba fecha'").get();
    assert.equal(plan.proxima_fecha, today(15));
  });

  test('crea plan por horas sumando el intervalo a las horas actuales', async () => {
    const maq = db.prepare('SELECT horas_uso FROM maquinas WHERE id = 1').get();
    await req('POST', '/api/planes', {
      maquina_id: 1, titulo: 'Plan prueba horas', tipo_frecuencia: 'horas', intervalo_horas: 300,
    });
    const plan = db.prepare("SELECT * FROM planes_mantenimiento WHERE titulo = 'Plan prueba horas'").get();
    assert.equal(plan.proximas_horas, maq.horas_uso + 300);
  });

  test('rechaza plan incompleto y máquina inexistente', async () => {
    assert.equal((await req('POST', '/api/planes', { titulo: 'X' })).status, 400);
    assert.equal(
      (await req('POST', '/api/planes', { maquina_id: 99999, titulo: 'X', tipo_frecuencia: 'fecha' })).status,
      404
    );
  });

  test('completar plan: reprograma, registra historial y descuenta repuesto', async () => {
    const plan = db.prepare("SELECT * FROM planes_mantenimiento WHERE titulo = 'Plan prueba fecha'").get();
    const rep = db.prepare("SELECT * FROM repuestos WHERE codigo = 'REP-004'").get(); // Boquilla MIG S/ 12.50
    const { status, data } = await req('POST', `/api/planes/${plan.id}/completar`, {
      responsable: 'Tester', horas_parada: 1, costo_estimado: 60, repuesto_id: rep.id, repuesto_cantidad: 2,
    });
    assert.equal(status, 200);
    assert.equal(data.costo_repuesto, 25);
    assert.equal(data.proxima_fecha, today(15));

    const repDespues = db.prepare('SELECT stock_actual FROM repuestos WHERE id = ?').get(rep.id);
    assert.equal(repDespues.stock_actual, rep.stock_actual - 2);

    const orden = db
      .prepare("SELECT * FROM incidencias_ordenes WHERE descripcion LIKE 'Preventivo completado: Plan prueba fecha%'")
      .get();
    assert.equal(orden.estado, 'cerrada');
    assert.equal(orden.costo_estimado, 85); // 60 mano de obra + 25 repuesto

    const mov = db.prepare('SELECT * FROM movimientos_repuesto WHERE orden_id = ?').get(orden.id);
    assert.equal(mov.tipo, 'salida');
    assert.equal(mov.cantidad, 2);
  });
});

describe('API: Incidencias y órdenes de trabajo', () => {
  let incId;

  test('reporta falla con foto de evidencia', async () => {
    const { status, data } = await req('POST', '/api/incidencias', {
      maquina_id: 4, reportado_por: 'Operario Test', prioridad: 'media', descripcion: 'Ruido en motor', evidencia_foto: PNG_1x1,
    });
    assert.equal(status, 201);
    assert.match(data.evidencia_foto, /^\/uploads\//);
    createdFiles.push(path.join(__dirname, '..', 'public', data.evidencia_foto));

    const img = await fetch(BASE + data.evidencia_foto);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    incId = data.id;
  });

  test('falla de prioridad alta detiene automáticamente la máquina', async () => {
    await req('POST', '/api/incidencias', { maquina_id: 2, prioridad: 'alta', descripcion: 'Fuga crítica' });
    const maq = db.prepare('SELECT estado FROM maquinas WHERE id = 2').get();
    assert.equal(maq.estado, 'detenida');
  });

  test('rechaza reporte sin descripción', async () => {
    assert.equal((await req('POST', '/api/incidencias', { maquina_id: 1 })).status, 400);
  });

  test('atender orden pone la máquina en mantenimiento', async () => {
    const { status } = await req('PATCH', `/api/incidencias/${incId}`, { estado: 'en_proceso' });
    assert.equal(status, 200);
    assert.equal(db.prepare('SELECT estado FROM maquinas WHERE id = 4').get().estado, 'mantenimiento');
  });

  test('cerrar orden descuenta repuesto, suma costo y reactiva la máquina', async () => {
    const rep = db.prepare("SELECT * FROM repuestos WHERE codigo = 'REP-005'").get(); // Correa S/ 38
    const { status } = await req('PATCH', `/api/incidencias/${incId}`, {
      estado: 'cerrada', horas_parada: 2, costo_estimado: 80, repuesto_id: rep.id, repuesto_cantidad: 1,
    });
    assert.equal(status, 200);

    const orden = db.prepare('SELECT * FROM incidencias_ordenes WHERE id = ?').get(incId);
    assert.equal(orden.estado, 'cerrada');
    assert.equal(orden.costo_estimado, 118);
    assert.ok(orden.fecha_cierre);
    assert.equal(db.prepare('SELECT stock_actual FROM repuestos WHERE id = ?').get(rep.id).stock_actual, rep.stock_actual - 1);
    assert.equal(db.prepare('SELECT estado FROM maquinas WHERE id = 4').get().estado, 'activa');
  });

  test('lista incidencias con abiertas primero', async () => {
    const { data } = await req('GET', '/api/incidencias');
    const peso = { abierta: 0, en_proceso: 1, cerrada: 2 };
    for (let i = 1; i < data.length; i++) {
      assert.ok(peso[data[i - 1].estado] <= peso[data[i].estado]);
    }
  });
});

describe('API: Inventario de repuestos', () => {
  let repId;

  test('agrega repuesto nuevo', async () => {
    const { status, data } = await req('POST', '/api/repuestos', {
      codigo: 'rep-900', nombre: 'Rodamiento 6205', stock_actual: 1, stock_minimo: 2, costo_unitario: 25,
    });
    assert.equal(status, 201);
    repId = data.id;
  });

  test('rechaza código de repuesto duplicado', async () => {
    assert.equal((await req('POST', '/api/repuestos', { codigo: 'REP-900', nombre: 'Dup' })).status, 400);
  });

  test('entrada de stock suma unidades', async () => {
    const { data } = await req('POST', `/api/repuestos/${repId}/movimiento`, { tipo: 'entrada', cantidad: 3 });
    assert.equal(data.stock_actual, 4);
  });

  test('salida de stock nunca deja inventario negativo', async () => {
    const { data } = await req('POST', `/api/repuestos/${repId}/movimiento`, { tipo: 'salida', cantidad: 10 });
    assert.equal(data.stock_actual, 0);
  });

  test('repuestos críticos aparecen primero', async () => {
    const { data } = await req('GET', '/api/repuestos');
    const flags = data.map((r) => (r.stock_actual <= r.stock_minimo ? 1 : 0));
    assert.deepEqual(flags, [...flags].sort((a, b) => b - a));
  });
});

describe('API: Reportes y APIs externas', () => {
  test('Excel .xls contiene 3 hojas con encabezados', async () => {
    const { status, data, headers } = await req('GET', '/api/reportes/excel');
    assert.equal(status, 200);
    assert.match(headers.get('content-type'), /ms-excel/);
    assert.match(headers.get('content-disposition'), /reporte-ceroparada\.xls/);
    assert.equal((data.match(/<Worksheet /g) || []).length, 3);
    for (const hoja of ['Incidencias', 'Maquinas', 'Inventario']) {
      assert.ok(data.includes(`ss:Name="${hoja}"`), `falta la hoja ${hoja}`);
    }
  });

  test('CSV usa punto y coma (compatible con Excel en español) y BOM UTF-8', async () => {
    const res = await fetch(BASE + '/api/reportes/csv');
    const text = await res.text();
    assert.equal(res.status, 200);
    const header = text.replace(/^\uFEFF/, '').split('\r\n')[0];
    assert.equal(header.split(';').length, 12);
  });

  test('GET /api/externas responde con tipo de cambio y clima (en vivo o respaldo offline)', async () => {
    const { status, data } = await req('GET', '/api/externas');
    assert.equal(status, 200);
    assert.ok(Number(data.tipoCambio.usdPen) > 0);
    assert.equal(typeof data.clima.enVivo, 'boolean');
    assert.ok(data.lanIp);
  });
});

describe('Servidor: archivos estáticos y rutas', () => {
  test('sirve la interfaz principal', async () => {
    const res = await fetch(BASE + '/');
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes('CeroParada'));
  });

  test('404 para endpoint y archivo inexistentes', async () => {
    assert.equal((await req('GET', '/api/no-existe')).status, 404);
    assert.equal((await fetch(BASE + '/no-existe.html')).status, 404);
  });
});
