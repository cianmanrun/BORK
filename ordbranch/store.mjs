let db;
function open() {
  return (db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ordbranch-v1", 1);
    req.onupgradeneeded = () => {
      for (const n of ["versions", "publishes"])
        req.result.createObjectStore(n, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
export async function readAll(name) {
  const req = (await open()).transaction(name).objectStore(name).getAll();
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export async function put(name, obj) {
  const tx = (await open()).transaction(name, "readwrite");
  tx.objectStore(name).put(obj);
  return new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onabort = () => rej(tx.error || Error("Storage write failed."));
    tx.onerror = () => rej(tx.error);
  });
}
