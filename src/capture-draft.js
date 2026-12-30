let database;

function openDraftDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("stash-capture", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

export async function readCaptureDraft() {
  const db = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("drafts").objectStore("drafts").get("capture");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function writeCaptureDraft(text, atts) {
  const db = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("drafts", "readwrite");
    const drafts = tx.objectStore("drafts");
    if (text || atts.length) drafts.put({ text, atts }, "capture");
    else drafts.delete("capture");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
