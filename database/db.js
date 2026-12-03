const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Permite usar una base de datos aislada (ej. pruebas) con la variable CERO_DB_PATH
const DB_PATH = process.env.CERO_DB_PATH || path.join(__dirname, 'mantenimype.sqlite');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const db = new DatabaseSync(DB_PATH);

function addDays(baseDate, days) {
  const d = new Date(baseDate);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function initDatabase() {
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);

  // Migración segura para bases existentes: agregar columna evidencia_foto si no existe
  const cols = db.prepare('PRAGMA table_info(incidencias_ordenes)').all();
  if (!cols.some((c) => c.name === 'evidencia_foto')) {
    db.exec('ALTER TABLE incidencias_ordenes ADD COLUMN evidencia_foto TEXT');
  }

  const row = db.prepare('SELECT COUNT(*) AS total FROM empresas').get();
  if (row.total > 0) return;

  const today = new Date();

  // 1. Empresa MYPE de ejemplo
  const emp = db
    .prepare('INSERT INTO empresas (nombre, ruc, rubro) VALUES (?, ?, ?)')
    .run('Taller Metalmecánico Andino S.A.C.', '20604589123', 'Manufactura y Mecanizado Industrial');
  const empresaId = emp.lastInsertRowid;

  // 2. Usuarios con roles simples
  const insertUser = db.prepare(
    'INSERT INTO usuarios (empresa_id, nombre, rol, email) VALUES (?, ?, ?, ?)'
  );
  const adminId = insertUser.run(empresaId, 'Carlos Mendoza', 'admin', 'admin@tallerandino.pe').lastInsertRowid;
  const tecId = insertUser.run(empresaId, 'Luis Paredes', 'tecnico', 'tecnico@tallerandino.pe').lastInsertRowid;
  const opId = insertUser.run(empresaId, 'Jorge Quispe', 'operario', 'operario@tallerandino.pe').lastInsertRowid;

  // 3. Máquinas iniciales
  const insertMaq = db.prepare(`
    INSERT INTO maquinas (empresa_id, codigo, nombre, marca_modelo, area, estado, horas_uso, fecha_adquisicion)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const m1 = insertMaq.run(empresaId, 'MAQ-001', 'Torno Paralelo CNC', 'Haas TL-1', 'Mecanizado', 'activa', 1420, '2023-03-15').lastInsertRowid;
  const m2 = insertMaq.run(empresaId, 'MAQ-002', 'Compresor de Tornillo 15HP', 'Atlas Copco GA11', 'Servicios Generales', 'activa', 2890, '2022-07-10').lastInsertRowid;
  const m3 = insertMaq.run(empresaId, 'MAQ-003', 'Prensa Hidráulica 40T', 'Enerpac H-Frame', 'Conformado', 'detenida', 980, '2024-01-20').lastInsertRowid;
  const m4 = insertMaq.run(empresaId, 'MAQ-004', 'Soldadora MIG Industrial', 'Lincoln Power MIG 256', 'Soldadura', 'activa', 610, '2024-05-05').lastInsertRowid;
  const m5 = insertMaq.run(empresaId, 'MAQ-005', 'Fresadora Universal', 'Bridgeport Series I', 'Mecanizado', 'mantenimiento', 1750, '2021-11-12').lastInsertRowid;

  // 4. Planes de mantenimiento preventivo (por fecha y por horas de uso)
  const insertPlan = db.prepare(`
    INSERT INTO planes_mantenimiento
      (maquina_id, titulo, tipo_frecuencia, intervalo_dias, intervalo_horas, proxima_fecha, proximas_horas, ultimo_mantenimiento)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // Vencido por fecha
  insertPlan.run(m2, 'Cambio de filtro de aire y aceite', 'fecha', 60, null, addDays(today, -3), null, addDays(today, -63));
  // Próximo por horas de uso (1420 de 1450 horas -> faltan 30h)
  insertPlan.run(m1, 'Lubricación de guías y calibración de husillo', 'horas', null, 250, null, 1450, addDays(today, -25));
  // Próximo por fecha (en 4 días)
  insertPlan.run(m4, 'Limpieza de antorcha y revisión de rodillos', 'fecha', 30, null, addDays(today, 4), null, addDays(today, -26));
  // Al día por fecha
  insertPlan.run(m5, 'Revisión de rodamientos y caja de avances', 'fecha', 90, null, addDays(today, 42), null, addDays(today, -48));
  // Vencido por horas (980 vs 950)
  insertPlan.run(m3, 'Inspección de sellos y presión hidráulica', 'horas', null, 200, null, 950, addDays(today, -50));

  // 5. Incidencias / Órdenes de mantenimiento (historial + abiertas)
  const insertInc = db.prepare(`
    INSERT INTO incidencias_ordenes
      (maquina_id, usuario_id, reportado_por, tipo, prioridad, estado, descripcion, horas_parada, costo_estimado, fecha_reporte, fecha_cierre)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertInc.run(m3, opId, 'Jorge Quispe (Operario)', 'correctivo', 'alta', 'abierta', 'Fuga visible de aceite en cilindro principal durante prensado.', 6.5, 420, `${addDays(today, -1)} 14:20:00`, null);
  insertInc.run(m5, tecId, 'Luis Paredes (Técnico)', 'preventivo', 'media', 'en_proceso', 'Ajuste de correas y limpieza de sistema de refrigeración.', 2.0, 150, `${addDays(today, 0)} 08:30:00`, null);
  insertInc.run(m1, tecId, 'Luis Paredes (Técnico)', 'preventivo', 'baja', 'cerrada', 'Mantenimiento preventivo de 1200 horas completado sin novedades.', 1.5, 180, `${addDays(today, -25)} 09:00:00`, `${addDays(today, -25)} 10:30:00`);
  insertInc.run(m2, opId, 'Jorge Quispe (Operario)', 'correctivo', 'media', 'cerrada', 'Sobrecalentamiento leve en cabezal por filtro obstruido.', 3.0, 260, `${addDays(today, -18)} 11:15:00`, `${addDays(today, -18)} 14:15:00`);
  insertInc.run(m4, adminId, 'Carlos Mendoza (Admin)', 'preventivo', 'baja', 'cerrada', 'Reemplazo de boquilla y limpieza general.', 0.5, 85, `${addDays(today, -12)} 16:00:00`, `${addDays(today, -12)} 16:30:00`);

  // 6. Repuestos e insumos
  const insertRep = db.prepare(`
    INSERT INTO repuestos (empresa_id, codigo, nombre, unidad, stock_actual, stock_minimo, costo_unitario)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const r1 = insertRep.run(empresaId, 'REP-001', 'Aceite Hidráulico ISO VG 68 (Galón)', 'galón', 2, 4, 85.0).lastInsertRowid;
  const r2 = insertRep.run(empresaId, 'REP-002', 'Filtro de Aire Compresor GA11', 'unidad', 1, 2, 120.0).lastInsertRowid;
  const r3 = insertRep.run(empresaId, 'REP-003', 'Kit de Sellos Hidráulicos 40T', 'kit', 1, 2, 210.0).lastInsertRowid;
  const r4 = insertRep.run(empresaId, 'REP-004', 'Boquilla MIG 0.9mm', 'unidad', 14, 5, 12.5).lastInsertRowid;
  const r5 = insertRep.run(empresaId, 'REP-005', 'Correa Trapezoidal B-52', 'unidad', 5, 2, 38.0).lastInsertRowid;

  // 7. Movimientos iniciales de repuestos
  const insertMov = db.prepare(`
    INSERT INTO movimientos_repuesto (repuesto_id, tipo, cantidad, nota)
    VALUES (?, ?, ?, ?)
  `);
  insertMov.run(r1, 'salida', 2, 'Recarga preventiva en prensa y torno');
  insertMov.run(r2, 'salida', 1, 'Cambio por sobrecalentamiento compresor');
  insertMov.run(r4, 'entrada', 15, 'Compra mensual proveedor local');
  insertMov.run(r3, 'entrada', 1, 'Stock de seguridad');
  insertMov.run(r5, 'entrada', 5, 'Inventario inicial');
}

initDatabase();

module.exports = { db, addDays };
