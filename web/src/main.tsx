import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { applyTheme } from './lib/theme'
import { WorkshopApp } from './WorkshopApp'
import './index.css'

applyTheme()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('The application root element is missing')

createRoot(rootElement).render(
  <StrictMode>
    <WorkshopApp />
  </StrictMode>,
)
