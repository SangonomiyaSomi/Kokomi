// Bridge for the owner's login window: a narrow command channel and state from the main process.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('fishLogin', {
  cmd: (msg: unknown) => ipcRenderer.send('loginbar:cmd', msg),
  onState: (fn: (s: unknown) => void) => ipcRenderer.on('loginbar:state', (_e, s) => fn(s)),
})
