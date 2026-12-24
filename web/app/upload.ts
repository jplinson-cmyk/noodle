import { activeHeader } from './api.ts'

/** upload is the note that a form sends, for files.store on the server. */
export type Uploaded = { upload: string; name: string; mime: string; size: number }

const uploadFailed = 'The upload failed. Check the file size and type, then try again.'

/** Sends one file. fetch cannot say how far it is, XMLHttpRequest can. progress: 0 to 100. */
export function upload(file: File, progress?: (percent: number) => void, signal?: AbortSignal): Promise<Uploaded> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    const fail = () => {
      let message = uploadFailed
      try {
        // The server says it in words when the file is too large or of a kind that is not allowed.
        if (request.status >= 400 && request.status < 500) message = JSON.parse(request.responseText).message || message
      } catch {
        // Not our server that answered.
      }
      reject(new Error(message))
    }
    request.upload.onprogress = (event) => event.lengthComputable && progress?.(Math.floor((event.loaded / event.total) * 100))
    request.onload = () => {
      if (request.status < 200 || request.status > 299) return fail()
      try {
        resolve(JSON.parse(request.responseText))
      } catch {
        fail()
      }
    }
    request.onerror = fail
    request.onabort = () => reject(new DOMException('Stopped', 'AbortError'))
    signal?.addEventListener('abort', () => request.abort())
    const body = new FormData()
    body.append('file', file)
    request.open('POST', '/api/upload')
    for (const [name, value] of Object.entries(activeHeader())) request.setRequestHeader(name, value)
    request.send(body)
  })
}
