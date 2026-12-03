import { useEffect, useState } from 'react'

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
    window.electronAPI
      ?.getServerConfig?.()
      .then((cfg) => {
        if (alive) setRemote(cfg?.mode === 'remote')
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return remote
}
