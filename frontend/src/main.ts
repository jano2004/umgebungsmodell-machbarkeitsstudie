import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './style.css'

// Nach einem Neubau der Oberfläche fehlen die alten Dateien. Ein offenes Fenster lädt
// dann einmal neu, statt leer zu bleiben (höchstens einmal pro Minute).
window.addEventListener('vite:preloadError', e => {
  const last = Number(sessionStorage.getItem('umg.neuGeladen') || 0)
  if (Date.now() - last > 60000) { e.preventDefault(); sessionStorage.setItem('umg.neuGeladen', String(Date.now())); location.reload() }
})

createApp(App).use(createPinia()).use(router).mount('#app')
