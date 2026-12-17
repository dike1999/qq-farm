import { contextBridge } from 'electron'

contextBridge.exposeInMainWorld('qqfarm', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
})
