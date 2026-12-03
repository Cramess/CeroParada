# CeroParada

**CeroParada** es una plataforma digital ligera de gestión y mantenimiento industrial (**CMMS / GMAO**) diseñada para micro y pequeñas empresas (**MYPES**) peruanas. Reemplaza los cuadernos físicos y hojas de cálculo dispersas por una herramienta simple, económica y multiplataforma orientada al cumplimiento del **ODS 9 (Industria, Innovación e Infraestructura)**.

Disponible tanto como **aplicación de escritorio (Electron)** para la gestión del taller como en **versión web móvil (PWA)** para el reporte rápido de operarios en planta.

---

## Funcionalidades principales

- **Dashboard ODS 9:** Indicadores en tiempo real de disponibilidad de maquinaria, alertas preventivas, incidencias abiertas, repuestos críticos, **MTTR** y gráfico de horas de parada y costo por equipo.
- **Gestión de Máquinas y Códigos QR:** Inventario digital de equipos, control de horas de uso, historial completo y generación de etiquetas QR imprimibles con acceso directo al reporte de fallas.
- **Mantenimiento Preventivo:** Programación por fecha (cada *X* días) o por horas de uso, clasificación automática (*vencido*, *próximo*, *al día*) y reprogramación al completar el servicio.
- **Reporte Rápido de Fallas (Móvil):** Registro inmediato desde el celular con nivel de prioridad y carga de **evidencia fotográfica**. Las fallas de prioridad alta marcan automáticamente la máquina como *detenida*.
- **Inventario de Repuestos:** Control de stock mínimo con entradas/salidas rápidas y **descuento automático** al cerrar órdenes o completar mantenimientos preventivos.
- **Reportes Descargables:** Exportación a **Excel (`.xls` con 3 hojas: `Incidencias`, `Maquinas`, `Inventario`)**, descarga en **CSV** e impresión / guardado como **PDF**.

---

## Tecnologías y APIs utilizadas

- **Backend:** Node.js (`node:http`) + **SQLite nativo (`node:sqlite`)** con modelo relacional de 7 tablas.
- **Frontend:** HTML5, CSS3 (Responsive / PWA, tema claro y oscuro automático del sistema) y JavaScript.
- **Escritorio:** Electron (con soporte nativo para Windows 11 Acrylic y color de énfasis del sistema).
- **APIs externas gratuitas integradas (con respaldo offline):**
  - **Open-Meteo:** temperatura y humedad relativa en Lima con alerta preventiva de condensación (`>= 80% HR`).
  - **Open Exchange Rates:** tipo de cambio **USD → PEN** en vivo para referencia de costos de repuestos importados.
  - **QRServer:** generación de códigos QR escaneables para cada máquina.

---

## Estructura del proyecto

```text
├── database/
│   ├── schema.sql          # Esquema relacional SQL (7 tablas)
│   └── db.js               # Inicialización SQLite y datos de demostración
├── docs/
│   └── arquitectura-y-bd.md # Arquitectura del sistema y Diagrama ER
├── electron/
│   └── main.js             # Proceso principal de Electron
├── public/
│   ├── icons/logo.png      # Logo e ícono de la aplicación
│   ├── index.html          # Interfaz web / PWA
│   ├── styles.css          # Estilos responsive, claro/oscuro y glassmorphism
│   ├── app.js              # Lógica del cliente
│   └── manifest.json       # Manifiesto PWA
├── tests/
│   └── ceroparada.test.js  # Suite de 40 pruebas unitarias e integración
├── server.js               # API REST y servidor estático
└── package.json
```

---

## Requisitos

- **Node.js 22.5 o superior** (para soporte nativo de `node:sqlite`).

---

## Instalación y ejecución

1. Clonar el repositorio e instalar dependencias:
   ```powershell
   npm install
   ```
   *(En Windows PowerShell con restricción de scripts, usa `npm.cmd install`.)*

2. **Ejecutar como aplicación de escritorio (Electron):**
   ```powershell
   npm start
   ```

3. **Ejecutar en modo Web / Red local (para celulares):**
   ```powershell
   npm run web
   ```
   Luego abrir en el navegador: `http://localhost:3000`

4. **Ejecutar pruebas unitarias y de integración (40 pruebas):**
   ```powershell
   npm test
   ```

---

## Documentación técnica

- Arquitectura de 3 capas, Diagrama Entidad-Relación (ER) y diccionario de datos disponibles en [docs/arquitectura-y-bd.md](docs/arquitectura-y-bd.md).

---

*Proyecto académico desarrollado para la carrera de Diseño y Desarrollo de Software — Tecsup (Ciclo 2026-1).*
