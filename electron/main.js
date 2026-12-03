const path = require('node:path');
const { app, BrowserWindow, Menu, shell, systemPreferences, nativeTheme } = require('electron');
const { startServer } = require('../server');

let mainWindow = null;
let httpServer = null;

// Seguir automáticamente el tema claro/oscuro configurado en Windows
nativeTheme.themeSource = 'system';

function applyWindowsAccent(win) {
  if (!win || win.isDestroyed()) return;
  let hex = '1b4965';
  try {
    const raw = systemPreferences.getAccentColor(); // formato rrggbbaa en Windows
    if (raw && raw.length >= 6) hex = raw.slice(0, 6);
  } catch {
    // Fallback corporativo si el SO no reporta color de énfasis
  }
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  win.webContents.executeJavaScript(`
    document.body.classList.add('electron-mica');
    document.documentElement.style.setProperty('--win-accent', '#${hex}');
    document.documentElement.style.setProperty('--win-accent-rgb', '${r}, ${g}, ${b}');
  `);
}

async function createWindow() {
  // Inicia el servidor local integrado en un puerto disponible (0 = automático)
  const started = await startServer(0);
  httpServer = started.server;
  const appUrl = `http://127.0.0.1:${started.port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    title: 'CeroParada | Gestión Industrial ODS 9',
    icon: path.join(__dirname, '..', 'public', 'icons', 'logo.png'),
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  // Menú minimalista de escritorio (incluye selector de material Windows 11)
  const menuTemplate = [
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Imprimir / Guardar PDF',
          accelerator: 'CmdOrCtrl+P',
          click: () => mainWindow && mainWindow.webContents.print(),
        },
        { type: 'separator' },
        { label: 'Salir', role: 'quit' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        {
          label: 'Efecto Windows Mica',
          click: () => {
            if (!mainWindow) return;
            mainWindow.setBackgroundMaterial('mica');
            mainWindow.webContents.executeJavaScript("document.body.classList.add('electron-mica')");
          },
        },
        {
          label: 'Efecto Windows Acrílico (Más translúcido)',
          click: () => {
            if (!mainWindow) return;
            mainWindow.setBackgroundMaterial('acrylic');
            mainWindow.webContents.executeJavaScript("document.body.classList.add('electron-mica')");
          },
        },
        {
          label: 'Fondo Sólido Corporativo',
          click: () => {
            if (!mainWindow) return;
            mainWindow.setBackgroundMaterial('none');
            mainWindow.webContents.executeJavaScript("document.body.classList.remove('electron-mica')");
          },
        },
        { type: 'separator' },
        {
          label: 'Tema: Automático (Sistema)',
          click: () => { nativeTheme.themeSource = 'system'; },
        },
        {
          label: 'Tema: Oscuro',
          click: () => { nativeTheme.themeSource = 'dark'; },
        },
        {
          label: 'Tema: Claro',
          click: () => { nativeTheme.themeSource = 'light'; },
        },
        { type: 'separator' },
        { label: 'Recargar', role: 'reload' },
        { label: 'Pantalla Completa', role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'Herramientas de Desarrollo', role: 'toggleDevTools' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  // Activar fondo transparente y color de énfasis nativo de Windows 11
  mainWindow.webContents.on('did-finish-load', () => {
    applyWindowsAccent(mainWindow);
  });

  if (process.platform === 'win32') {
    systemPreferences.on('accent-color-changed', () => {
      applyWindowsAccent(mainWindow);
    });
  }

  // Abrir enlaces externos fuera de la app si existieran
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(appUrl)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  await mainWindow.loadURL(appUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (httpServer) {
    httpServer.close();
    httpServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
