import { useEffect, useState } from 'react'

// Every artifact card asks; one IPC answers for all of them. The renderer
// reloads after a mode switch, so the cached answer cannot go stale.
let configRequest: Promise<string | null> | null = null

function serverMode(): Promise<string | null> {
  if (!configRequest) {
    configRequest = window.electronAPI
      ?.getServerConfig?.()
      .then((cfg) => cfg?.mode ?? null)
      .catch(() => null) ?? Promise.resolve(null)
  }
  return configRequest
}

/**
 * True when the desktop shell points at a CowAgent server elsewhere.
 *
 * Rendered paths belong to that server, so page exports must download them
 * instead of handing them to shell.openPath/print. Defaults to false until the
 * IPC answers: local mode then behaves exactly as before.
 */
export function useRemoteBackend(): boolean {
  const [remote, setRemote] = useState(false)
  useEffect(() => {
    let alive = true
    serverMode().then((mode) => {
      if (alive) setRemote(mode === 'remote')
    })
    return () => {
      alive = false
    }
  }, [])
  return remote
}

/** The mode at this instant, for an action that must not race the first IPC.
 *  `fallback` covers shells that cannot answer at all. */
export function remoteBackendMode(fallback = false): Promise<boolean> {
  return serverMode().then((mode) => (mode ? mode === 'remote' : fallback))
}
