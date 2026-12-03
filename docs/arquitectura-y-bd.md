# Arquitectura del Sistema y Modelo de Base de Datos
**Proyecto:** CeroParada — Plataforma Digital de Gestión y Mantenimiento Industrial (ODS 9)  
**Carrera:** Diseño y Desarrollo de Software — Tecsup  

---

## 1. Arquitectura General del Sistema

La plataforma sigue una arquitectura **cliente-servidor desacoplada en 3 capas**, diseñada bajo principios de bajo costo, simplicidad operativa y enfoque *Mobile-First* (PWA) para adaptarse a la realidad de las MYPES industriales peruanas.

```mermaid
flowchart LR
    subgraph Cliente["Capa de Presentación (Web / PWA Móvil)"]
        A1["Panel Web (Admin / Dueño)<br/>Dashboard, Calendario, Reportes"]
        A2["Vista Móvil (Operario / Técnico)<br/>Escaneo QR y Reporte de Fallas"]
    end

    subgraph Backend["Capa de Lógica de Negocio (API REST - Node.js)"]
        B1["Módulo de Máquinas y QR"]
        B2["Motor de Alertas Preventivas<br/>(por Fecha / Horas de Uso)"]
        B3["Gestión de Incidencias y Órdenes"]
        B4["Control de Inventario y Reportes"]
    end

    subgraph Datos["Capa de Persistencia"]
        C1[("Base de Datos Relacional<br/>SQLite (MVP) / PostgreSQL (Prod)")]
    end

    A1 <-->|"HTTP / JSON"| Backend
    A2 <-->|"HTTP / JSON"| Backend
    Backend <-->|"SQL"| C1
```

### Decisiones técnicas clave
- **PWA (Progressive Web App):** Permite que cualquier operario use la plataforma desde el navegador de su celular sin instalar apps pesadas ni requerir infraestructura costosa.
- **Trazabilidad por Código QR:** Cada máquina registrada genera un enlace/QR único (`/index.html?reportar=MAQ-001`) que lleva directamente al formulario rápido de reporte de fallas.
- **Persistencia Relacional:** En el prototipo local (MVP) se utiliza **SQLite nativo** (cero configuración) con un esquema SQL estándar listo para migrar directamente a **PostgreSQL / Supabase** en producción.

---

## 2. Diagrama Entidad-Relación (ER)

```mermaid
erDiagram
    EMPRESAS ||--o{ USUARIOS : "emplea"
    EMPRESAS ||--o{ MAQUINAS : "posee"
    EMPRESAS ||--o{ REPUESTOS : "almacena"

    MAQUINAS ||--o{ PLANES_MANTENIMIENTO : "tiene programado"
    MAQUINAS ||--o{ INCIDENCIAS_ORDENES : "registra"

    USUARIOS ||--o{ INCIDENCIAS_ORDENES : "reporta / atiende"

    INCIDENCIAS_ORDENES ||--o{ MOVIMIENTOS_REPUESTO : "consume"
    REPUESTOS ||--o{ MOVIMIENTOS_REPUESTO : "registra"

    EMPRESAS {
        int id PK
        string nombre
        string ruc
        string rubro
        datetime creado_en
    }

    USUARIOS {
        int id PK
        int empresa_id FK
        string nombre
        string rol "admin | tecnico | operario"
        string email
        boolean activo
    }

    MAQUINAS {
        int id PK
        int empresa_id FK
        string codigo UK "Ej: MAQ-001"
        string nombre
        string marca_modelo
        string area
        string estado "activa | mantenimiento | detenida"
        float horas_uso
        date fecha_adquisicion
    }

    PLANES_MANTENIMIENTO {
        int id PK
        int maquina_id FK
        string titulo
        string tipo_frecuencia "fecha | horas"
        int intervalo_dias
        float intervalo_horas
        date proxima_fecha
        float proximas_horas
        date ultimo_mantenimiento
    }

    INCIDENCIAS_ORDENES {
        int id PK
        int maquina_id FK
        int usuario_id FK
        string tipo "correctivo | preventivo"
        string prioridad "baja | media | alta"
        string estado "abierta | en_proceso | cerrada"
        string descripcion
        float horas_parada
        float costo_estimado
        datetime fecha_reporte
        datetime fecha_cierre
    }

    REPUESTOS {
        int id PK
        int empresa_id FK
        string codigo UK
        string nombre
        string unidad
        int stock_actual
        int stock_minimo
        float costo_unitario
    }

    MOVIMIENTOS_REPUESTO {
        int id PK
        int repuesto_id FK
        int orden_id FK
        string tipo "entrada | salida"
        int cantidad
        string nota
        datetime fecha
    }
```

---

## 3. Diccionario de Datos (Resumen)

| Tabla | Propósito | Campos críticos para el negocio |
| :--- | :--- | :--- |
| `empresas` | Soporta operación multi-taller (modelo SaaS para MYPES). | `ruc`, `rubro` |
| `usuarios` | Controla el acceso por rol simple (`admin`, `tecnico`, `operario`). | `rol` |
| `maquinas` | Inventario digital de activos con contador de horas y estado en tiempo real. | `codigo` (QR), `estado`, `horas_uso` |
| `planes_mantenimiento` | Define reglas de mantenimiento preventivo por calendario o por horas de uso. | `tipo_frecuencia`, `proxima_fecha`, `proximas_horas` |
| `incidencias_ordenes` | Historial unificado de fallas reportadas desde celular y mantenimientos ejecutados. | `tipo`, `prioridad`, `horas_parada`, `costo_estimado` |
| `repuestos` | Control básico de insumos críticos para evitar demoras por falta de stock. | `stock_actual`, `stock_minimo` |
| `movimientos_repuesto` | Trazabilidad de consumo de repuestos por orden de mantenimiento. | `tipo`, `cantidad`, `orden_id` |

---

## 4. Indicadores de Impacto (ODS 9)

El modelo permite calcular automáticamente métricas reales para la toma de decisiones:
1. **Disponibilidad de maquinaria (%):** `(Máquinas activas / Total de máquinas) × 100`.
2. **Horas de parada acumuladas:** Suma de `horas_parada` en órdenes correctivas para identificar equipos críticos.
3. **Cumplimiento preventivo:** Relación entre planes al día frente a planes vencidos.
4. **Salud de inventario:** Cantidad de repuestos por debajo de su `stock_minimo`.
