const crypto = require('crypto');

function cloneValue(val) {
  if (val === null || val === undefined) return val;
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(cloneValue);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = cloneValue(v);
    }
    return out;
  }
  return val;
}

function makeDocSnapshot(id, dataObj) {
  const exists = dataObj !== undefined && dataObj !== null;
  const copy = exists ? cloneValue(dataObj) : undefined;
  return {
    id,
    exists,
    ref: null,
    data: () => (exists ? cloneValue(copy) : undefined),
  };
}

function createInMemoryFirestore() {
  const store = new Map(); // collectionName -> Map<docId, data>

  function getColMap(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function makeDocRef(colName, id) {
    const docId = id || crypto.randomBytes(10).toString('hex');
    const ref = {
      id: docId,
      path: `${colName}/${docId}`,
      async get() {
        const map = getColMap(colName);
        const snap = makeDocSnapshot(docId, map.get(docId));
        snap.ref = ref;
        return snap;
      },
      async set(data, options = {}) {
        const map = getColMap(colName);
        const incoming = cloneValue(data);
        if (options.merge && map.has(docId)) {
          map.set(docId, { ...map.get(docId), ...incoming });
        } else {
          map.set(docId, incoming);
        }
      },
      async update(updates) {
        const map = getColMap(colName);
        if (!map.has(docId)) {
          const err = new Error(`Document ${colName}/${docId} not found`);
          err.code = 5;
          throw err;
        }
        map.set(docId, { ...map.get(docId), ...cloneValue(updates) });
      },
      async delete() {
        getColMap(colName).delete(docId);
      },
    };
    return ref;
  }

  function compareVal(a, b) {
    const av = a instanceof Date ? a.getTime() : a;
    const bv = b instanceof Date ? b.getTime() : b;
    if (av < bv) return -1;
    if (av > bv) return 1;
    return 0;
  }

  function makeQuery(colName, filters = [], orders = [], limitNum = null) {
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filters, { field, op, value }], orders, limitNum);
      },
      orderBy(field, dir = 'asc') {
        return makeQuery(colName, filters, [...orders, { field, dir }], limitNum);
      },
      limit(n) {
        return makeQuery(colName, filters, orders, n);
      },
      select() {
        return makeQuery(colName, filters, orders, limitNum);
      },
      async get() {
        const map = getColMap(colName);
        let items = [];
        for (const [id, data] of map.entries()) {
          let match = true;
          for (const f of filters) {
            const val = data[f.field];
            const valCmp = val instanceof Date ? val.getTime() : val;
            const filterCmp = f.value instanceof Date ? f.value.getTime() : f.value;
            if (f.op === '==') {
              if (valCmp !== filterCmp) {
                match = false;
                break;
              }
            } else if (f.op === '<') {
              if (!(valCmp < filterCmp)) {
                match = false;
                break;
              }
            } else if (f.op === '<=') {
              if (!(valCmp <= filterCmp)) {
                match = false;
                break;
              }
            } else if (f.op === '>') {
              if (!(valCmp > filterCmp)) {
                match = false;
                break;
              }
            } else if (f.op === '>=') {
              if (!(valCmp >= filterCmp)) {
                match = false;
                break;
              }
            } else if (f.op === 'in') {
              if (!Array.isArray(f.value) || !f.value.includes(val)) {
                match = false;
                break;
              }
            }
          }
          if (match) items.push({ id, data });
        }

        for (const o of orders) {
          items.sort((a, b) => {
            const cmp = compareVal(a.data[o.field], b.data[o.field]);
            return o.dir === 'desc' ? -cmp : cmp;
          });
        }

        if (limitNum !== null && limitNum !== undefined) {
          items = items.slice(0, limitNum);
        }

        const docs = items.map((item) => {
          const ref = makeDocRef(colName, item.id);
          const snap = makeDocSnapshot(item.id, item.data);
          snap.ref = ref;
          return snap;
        });

        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
        };
      },
    };
  }

  let txQueue = Promise.resolve();

  const db = {
    collection(name) {
      const q = makeQuery(name);
      return {
        ...q,
        doc(id) {
          return makeDocRef(name, id);
        },
      };
    },
    async getAll(...refs) {
      return Promise.all(refs.map((r) => r.get()));
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) {
          ops.push(() => ref.set(data, opts));
        },
        update(ref, updates) {
          ops.push(() => ref.update(updates));
        },
        delete(ref) {
          ops.push(() => ref.delete());
        },
        async commit() {
          for (const fn of ops) await fn();
        },
      };
    },
    async runTransaction(fn) {
      const exec = async () => {
        const writes = [];
        const tx = {
          async get(ref) {
            return ref.get();
          },
          set(ref, data, opts) {
            writes.push(() => ref.set(data, opts));
          },
          update(ref, updates) {
            writes.push(() => ref.update(updates));
          },
          delete(ref) {
            writes.push(() => ref.delete());
          },
        };
        const result = await fn(tx);
        for (const w of writes) await w();
        return result;
      };
      const next = txQueue.then(exec, exec);
      txQueue = next.catch(() => {});
      return next;
    },
    _reset() {
      store.clear();
    },
  };

  return db;
}

module.exports = { createInMemoryFirestore };
