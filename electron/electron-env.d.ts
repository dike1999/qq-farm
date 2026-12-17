export {}

declare global {
  interface Window {
    qqfarm: {
      platform: NodeJS.Platform
      versions: {
        electron: string
        chrome: string
        node: string
      }
    }
  }
}
