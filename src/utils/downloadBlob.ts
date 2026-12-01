/**
 * Save a Blob as a file through a temporary `<a download>` link.
 *
 * The one place the app does this, because the object URL must NOT be revoked
 * straight after `click()`. The click only starts the download; the browser
 * reads the blob afterwards. Safari on iOS in particular may read it only once
 * its download prompt is answered, and a URL revoked by then fails with
 * "WebKitBlobResource error 1" - the file never arrives. So the URL is released
 * later (BLOB_URL_REVOKE_DELAY_MS); holding a backup-sized blob that long costs
 * nothing that matters.
 */

/** How long a download's object URL stays valid after the click. */
export const BLOB_URL_REVOKE_DELAY_MS = 60_000;

/** Revoke an object URL once the browser has had time to read it. */
function revokeObjectUrlLater(url: string): void {
  setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_REVOKE_DELAY_MS);
}

/** Trigger a browser download of `blob` named `filename`. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    document.body.removeChild(a);
    revokeObjectUrlLater(url);
  }
}
