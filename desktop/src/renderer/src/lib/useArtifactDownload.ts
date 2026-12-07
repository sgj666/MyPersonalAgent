import { useCallback } from 'react'
import apiClient from '../api/client'
import { t, tf } from '../i18n'
import { downloadArtifact, type ArtifactDownloadResult, type ArtifactTarget } from './artifactDownload'
import { showToast } from './toast'
import { useRemoteBackend, remoteBackendMode } from './useRemoteBackend'

export type ArtifactDownloader = (target: ArtifactTarget) => Promise<ArtifactDownloadResult>

/**
 * A download action for artifact cards, the artifacts preview and the
 * workspace panel. Remote files go through the shell's save dialog; local ones
 * are revealed. The outcome is reported here so every entry point behaves the
 * same: cancellation is silent, a failure names the reason.
 */
export function useArtifactDownload(): ArtifactDownloader {
  const remote = useRemoteBackend()
  return useCallback<ArtifactDownloader>(
    async (target) => {
      // Re-read at click time: a click can land before the first IPC answered,
      // and taking the local branch for a server file would fail the download.
      const isRemote = await remoteBackendMode(remote)
      const result = await downloadArtifact(target, {
        remote: isRemote,
        save: window.electronAPI?.saveFileFromUrl,
        absoluteUrl: (path) => apiClient.getFileUrl(path),
        downloadUrl: (absPath) => apiClient.getDownloadFileUrl(absPath),
        reveal: window.electronAPI?.revealPath,
      })
      if (result.status === 'saved') {
        showToast(tf('ws_download_saved', { path: result.path }))
      } else if (result.status === 'failed') {
        showToast(result.message ? `${t('ws_download_failed')}: ${result.message}` : t('ws_download_failed'))
      } else if (result.status === 'unsupported' && target.rawUrl) {
        // No shell to save with: let the browser handle the URL as before.
        window.open(apiClient.getFileUrl(target.rawUrl), '_blank')
      }
      return result
    },
    [remote]
  )
}
