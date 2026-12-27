import './styles/iipark.css'
import './styles/chat.css'
import './styles/settings.css'
import './styles/language.css'
import { languageClient } from './state/i18n.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App, IIParkErrorBoundary } from './App.js'
import { TaskBrowser } from './components/TaskBrowser.js'
import { IIParkProvider, IIParkStore } from './state/store.js'

const store = new IIParkStore('personal')
const rootEl = document.getElementById('root')

if (rootEl) {
  const disconnect = languageClient.connect(window.iipark?.language, document.documentElement)
  const product = document.title
  const updateTitle = () => { document.title = product + ' — ' + languageClient.getSnapshot().t('app.workspace') }
  const stopTitle = languageClient.subscribe(updateTitle)
  updateTitle()
  const refresh = () => languageClient.refresh().catch(() => {
    // Keep the last committed language (or navigator.languages on first paint).
  })
  window.addEventListener('languagechange', refresh)
  window.addEventListener('unload', () => {
    window.removeEventListener('languagechange', refresh)
    stopTitle()
    disconnect()
  }, { once: true })

  // Read the preference before mounting. Subsequent switches update subscribers
  // in place, without remounting the application or replacing input elements.
  void refresh().then(() => {
    createRoot(rootEl).render(
      <StrictMode>
        <IIParkErrorBoundary>
          <IIParkProvider store={store}>
            <TaskBrowser><App /></TaskBrowser>
          </IIParkProvider>
        </IIParkErrorBoundary>
      </StrictMode>
    )
  })
}
