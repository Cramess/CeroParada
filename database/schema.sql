-- ============================================================================
-- CeroParada - Esquema Relacional de Base de Datos (ODS 9)
-- Compatible con SQLite (MVP local) y adaptable directamente a PostgreSQL
-- ============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS empresas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    ruc TEXT,
    rubro TEXT,
    creado_en TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    empresa_id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('admin', 'tecnico', 'operario')),
    email TEXT,
    activo INTEGER DEFAULT 1,
    FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS maquinas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    empresa_id INTEGER NOT NULL,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    marca_modelo TEXT,
    area TEXT,
    estado TEXT NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'mantenimiento', 'detenida')),
    horas_uso REAL NOT NULL DEFAULT 0,
    fecha_adquisicion TEXT,
    creado_en TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS planes_mantenimiento (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    maquina_id INTEGER NOT NULL,
    titulo TEXT NOT NULL,
    tipo_frecuencia TEXT NOT NULL CHECK (tipo_frecuencia IN ('fecha', 'horas')),
    intervalo_dias INTEGER,
    intervalo_horas REAL,
    proxima_fecha TEXT,
    proximas_horas REAL,
    ultimo_mantenimiento TEXT,
    FOREIGN KEY (maquina_id) REFERENCES maquinas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS incidencias_ordenes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    maquina_id INTEGER NOT NULL,
    usuario_id INTEGER,
    reportado_por TEXT,
    tipo TEXT NOT NULL CHECK (tipo IN ('correctivo', 'preventivo')),
    prioridad TEXT NOT NULL DEFAULT 'media' CHECK (prioridad IN ('baja', 'media', 'alta')),
    estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'en_proceso', 'cerrada')),
    descripcion TEXT NOT NULL,
    horas_parada REAL DEFAULT 0,
    costo_estimado REAL DEFAULT 0,
    evidencia_foto TEXT,
    fecha_reporte TEXT DEFAULT (datetime('now', 'localtime')),
    fecha_cierre TEXT,
    FOREIGN KEY (maquina_id) REFERENCES maquinas(id) ON DELETE CASCADE,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS repuestos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    empresa_id INTEGER NOT NULL,
    codigo TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL,
    unidad TEXT NOT NULL DEFAULT 'unidad',
    stock_actual INTEGER NOT NULL DEFAULT 0,
    stock_minimo INTEGER NOT NULL DEFAULT 2,
    costo_unitario REAL NOT NULL DEFAULT 0,
    FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS movimientos_repuesto (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    repuesto_id INTEGER NOT NULL,
    orden_id INTEGER,
    tipo TEXT NOT NULL CHECK (tipo IN ('entrada', 'salida')),
    cantidad INTEGER NOT NULL,
    nota TEXT,
    fecha TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (repuesto_id) REFERENCES repuestos(id) ON DELETE CASCADE,
    FOREIGN KEY (orden_id) REFERENCES incidencias_ordenes(id) ON DELETE SET NULL
);
