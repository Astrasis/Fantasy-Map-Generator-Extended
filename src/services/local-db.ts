// A key-value store over IndexedDB, for blobs too large for localStorage
const DATABASE_NAME = "d2";
const STORE_NAME = "s";

interface Connection {
  promise: Promise<IDBDatabase>;
  waiting: number;
  pending: boolean;
  abandon: () => void;
}
let opening: Connection | undefined;

const isSupported = (): boolean => typeof indexedDB !== "undefined";

function openDatabase(): Connection {
  if (opening) return opening;
  let abandoned = false;
  let rejectOpening: (error: Error) => void = () => {};
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    rejectOpening = reject;
    if (!isSupported()) return reject(new Error("IndexedDB is not supported"));
    const request = indexedDB.open(DATABASE_NAME);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME))
        request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
    };
    request.onsuccess = () => {
      if (abandoned) {
        request.result.close();
        return;
      }
      connection.pending = false;
      request.result.onversionchange = () => {
        request.result.close();
        if (opening === connection) opening = undefined;
      };
      request.result.onclose = () => {
        if (opening === connection) opening = undefined;
      };
      resolve(request.result);
    };
    request.onblocked = request.onerror = () => {
      abandoned = true;
      reject(request.error ?? new Error("IndexedDB open blocked or failed"));
    };
  });
  const connection: Connection = {
    promise,
    waiting: 0,
    pending: true,
    abandon: () => {
      abandoned = true;
      connection.pending = false;
      if (opening === connection) opening = undefined;
      rejectOpening(new Error("IndexedDB connection abandoned"));
    }
  };
  opening = connection;
  void promise.catch(() => {
    connection.pending = false;
    if (opening === connection) opening = undefined;
  });
  return connection;
}

function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, result: (value: T) => void, fail: (error: unknown) => void) => void,
  signal?: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    let active: IDBTransaction | undefined;
    let connection: Connection | undefined;
    let waiting = false;
    let finished = false;
    let value: T;
    const fail = (error: unknown) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", abort);
      if (connection && waiting) {
        waiting = false;
        connection.waiting--;
        if (!connection.waiting && connection.pending) connection.abandon();
      }
      try {
        active?.abort();
      } catch {
        // A completed transaction can no longer be aborted.
      }
      reject(error);
    };
    const abort = () => fail(signal?.reason ?? new Error("IndexedDB operation aborted"));
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    connection = openDatabase();
    connection.waiting++;
    waiting = true;
    void connection.promise.then(db => {
      if (finished) return;
      waiting = false;
      connection!.waiting--;
      try {
        active = db.transaction(STORE_NAME, mode);
        active.oncomplete = () => {
          if (finished) return;
          finished = true;
          signal?.removeEventListener("abort", abort);
          resolve(value);
        };
        active.onabort = active.onerror = () => fail(active?.error ?? new Error("IndexedDB transaction aborted"));
        run(
          active.objectStore(STORE_NAME),
          next => {
            value = next;
          },
          fail
        );
      } catch (error) {
        fail(error);
      }
    }, fail);
  });
}

/** Any value IndexedDB can clone; null when the key is missing */
function get<T = Blob>(key: string, signal?: AbortSignal): Promise<T | null> {
  return transaction(
    "readonly",
    (store, result) => {
      const request = store.get(key);
      request.onsuccess = () => result(request.result?.value ?? null);
    },
    signal
  );
}

function set(key: string, value: unknown, signal?: AbortSignal): Promise<void> {
  return transaction(
    "readwrite",
    store => {
      store.put({ key, value });
    },
    signal
  );
}

/** Read, change and verify under one exclusive transaction. The callback must be synchronous. */
function update<T>(key: string, change: (current: T | null) => T, signal?: AbortSignal): Promise<T> {
  return transaction(
    "readwrite",
    (store, result, fail) => {
      const read = store.get(key);
      read.onsuccess = () => {
        try {
          signal?.throwIfAborted();
          const next = change(read.result?.value ?? null);
          store.put({ key, value: next });
          const check = store.get(key);
          check.onsuccess = () => {
            if (JSON.stringify(check.result?.value) !== JSON.stringify(next))
              fail(new Error("Resource storage verification failed"));
            else result(next);
          };
        } catch (error) {
          fail(error);
        }
      };
    },
    signal
  );
}

export const LocalDB = { isSupported, get, set, update };
