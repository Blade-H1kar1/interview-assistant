import * as React from 'react'
import * as ReactDOM from 'react-dom/client'
import '@renderer/styles/globals.css'
import { App } from '@renderer/App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
