import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './i18n'
// MapLibre's stylesheet must load BEFORE ours. It sets `.maplibregl-map {
// position: relative }`, which — at equal specificity — would otherwise win
// over Tailwind's `absolute` utility and collapse the map container to zero
// height. Tailwind utilities have to come last to take precedence.
import 'maplibre-gl/dist/maplibre-gl.css'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error('Root element #root not found')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
