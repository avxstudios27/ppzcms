import type { FloorAlert } from "./alerts";

let database: Promise<IDBDatabase> | undefined;

function openAlerts() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("powerplay-zone-alerts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("alerts");
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => { database = undefined; throw error; });
}

export async function editAlerts<T>(
  scope: string,
  edit: (previous: FloorAlert[]) => { changed: boolean; alerts: FloorAlert[]; value: T },
): Promise<T> {
  const db = await openAlerts();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("alerts", "readwrite");
    const store = tx.objectStore("alerts");
    const read = store.get(scope);
    let result: T;
    let cause: unknown;

    read.onsuccess = () => {
      try {
        const { changed, alerts, value } = edit((read.result as FloorAlert[] | undefined) ?? []);
        result = value;
        if (changed) store.put(alerts, scope);
      } catch (error) {
        cause = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(cause ?? tx.error);
  });
}
