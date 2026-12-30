function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export function base64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
export async function browserKey(create: boolean) {
  const open = indexedDB.open("luban", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("keys");
  const db = await result(open);
  try {
    let pair: CryptoKeyPair | undefined = await result(
      db.transaction("keys").objectStore("keys").get("browser"),
    );
    if (!pair && create) {
      pair = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["sign", "verify"],
      );
      const tx = db.transaction("keys", "readwrite");
      tx.objectStore("keys").put(pair, "browser");
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    }
    if (!pair) return;
    return {
      key: base64(await crypto.subtle.exportKey("spki", pair.publicKey)),
      privateKey: pair.privateKey,
    };
  } finally {
    db.close();
  }
}
