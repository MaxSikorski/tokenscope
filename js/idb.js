(function (s) {
  const TS = s.TS;
  const DB_NAME = 'tokenscope';
  const STORES = ['tokenizers', 'catalog'];
  let opening = null;

  // SPEC §3.2: one IndexedDB database holds downloaded tokenizers (key = git blob) and
  // the refreshed catalog (SPEC §3.1). IndexedDB is local, so this never touches the network.
  function open() {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => createStores(request.result);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        opening = null;
        reject(request.error);
      };
    });
    return opening;
  }

  function createStores(db) {
    for (const name of STORES) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    }
  }

  async function run(storeName, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  function get(storeName, key) {
    return run(storeName, 'readonly', store => store.get(key));
  }

  function put(storeName, key, value) {
    return run(storeName, 'readwrite', store => store.put(value, key));
  }

  function keys(storeName) {
    return run(storeName, 'readonly', store => store.getAllKeys());
  }

  function remove(storeName, key) {
    return run(storeName, 'readwrite', store => store.delete(key));
  }

  TS.idb = { open, get, put, keys, remove };
})(self);
