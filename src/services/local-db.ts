// A key-value store over IndexedDB, for blobs too large for localStorage
const DATABASE_NAME = "d2";
const STORE_NAME = "s";

let opening: Promise<IDBDatabase> | undefined;

const isSupported = (): boolean => typeof indexedDB !== "undefined";

function openDatabase(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    if (!isSupported()) return reject(new Error("IndexedDB is not supported"));
    const request = indexedDB.open(DATABASE_NAME);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME))
        request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = undefined;
      };
      resolve(request.result);
    };
    request.onblocked = () => {
      opening = undefined;
      reject(new Error("IndexedDB open blocked"));
    };
    request.onerror = () => {
      opening = undefined;
      reject(request.error ?? new Error("IndexedDB request error"));
    };
  });
  return opening;
}

/** Any value IndexedDB can clone; null when the key is missing */
async function get<T = Blob>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db.objectStoreNames.contains(STORE_NAME)) throw new Error("IndexedDB: no store found");
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    let value: T | null = null;
    request.onsuccess = () => {
      value = request.result?.value ?? null;
    };
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB read aborted"));
  });
}

async function set(key: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({ key, value });
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB write aborted"));
  });
}

export const LocalDB = { isSupported, get, set };
