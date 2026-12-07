import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { initThemeEarly } from './hooks/useTheme'
import { excalidrawAssetPath } from './lib/annotation'
import './index.css'
// Clay skin for the legacy pages; must stay after index.css (the Tailwind entry).
import './assets/clay-legacy.css'

// Excalidraw resolves its bundled fonts from here. Set before its lazy chunk
// is imported, so annotation text never falls back to the CDN.
window.EXCALIDRAW_ASSET_PATH = excalidrawAssetPath(window.location.protocol, document.baseURI)

// Apply persisted appearance + theme before first paint to avoid a flash.
initThemeEarly()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
