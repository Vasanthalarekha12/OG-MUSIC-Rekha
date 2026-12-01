import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import './index.css'
import { setupInstallApp } from './utils/installApp'

// "Install app" (home-screen app): service worker + the browser's install prompt
setupInstallApp()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
