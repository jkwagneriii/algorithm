import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { installMotionTokens } from './motion/tokens'
import './styles/app.css'

// Before first paint: the stylesheet references --ease-* and --dur-*, and an
// element that transitions once with those unresolved is a visible pop.
installMotionTokens()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
