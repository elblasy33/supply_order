/** The device's own small database: what must survive a reload, a closed app or a dead network. */
const NAME = "supply-offline";
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise<IDBDatabase>((ok, no) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("kv"); req.result.createObjectStore("outbox", { keyPath: "key" }); };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opening = null; }; ok(req.result); };
    req.onerror = () => { opening = null; no(req.error); };
  }));
}
/** Resolves when the change is on the disk, not merely asked for. */
async function run<T>(store: "kv" | "outbox", mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise<T>((ok, no) => {
    const tx = db.transaction(store, mode);
    const req = work(tx.objectStore(store));
    tx.oncomplete = () => ok(req ? req.result : (undefined as T));
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export const kvGet = <T,>(key: string) => run<T | undefined>("kv", "readonly", (s) => s.get(key) as IDBRequest<T | undefined>);
export const kvSet = (key: string, value: unknown) => run("kv", "readwrite", (s) => s.put(value, key));
export const kvDelete = (key: string) => run("kv", "readwrite", (s) => s.delete(key));
export const kvKeys = async () => (await run<IDBValidKey[]>("kv", "readonly", (s) => s.getAllKeys())).map(String);
export const boxAll = <T,>() => run<T[]>("outbox", "readonly", (s) => s.getAll() as IDBRequest<T[]>);
export const boxPut = (entry: unknown) => run("outbox", "readwrite", (s) => s.put(entry));
export const boxDelete = (key: string) => run("outbox", "readwrite", (s) => s.delete(key));
