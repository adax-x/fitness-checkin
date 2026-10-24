const assert = require('node:assert/strict')
const copy = value => structuredClone(value)
class Predicate {
  constructor(test) { this.test = test }
  and(other) { return new Predicate(v => this.test(v) && other.test(v)) }
}
function values(obj, path) {
  if (!path.length) return [obj]
  if (Array.isArray(obj)) return obj.flatMap(v => values(v, path))
  return obj == null ? [undefined] : values(obj[path[0]], path.slice(1))
}
function matches(row, condition) {
  if (condition instanceof Predicate) return condition.test(row)
  return Object.entries(condition).every(([key, expected]) => values(row, key.split('.')).some(v => expected instanceof Predicate ? expected.test(v) : v === expected))
}
class FakeDB {
  constructor() {
    this.tables = new Map()
    this.versions = new Map()
    this.retries = 0
    this.command = {
      gt: x => new Predicate(v => v > x), gte: x => new Predicate(v => v >= x),
      lt: x => new Predicate(v => v < x),
      and: (...conditions) => new Predicate(row => conditions.every(c => matches(row, c)))
    }
  }
  table(name) {
    if (!this.tables.has(name)) this.tables.set(name, new Map())
    return this.tables.get(name)
  }
  seed(name, id, data) { this.write(name, id, data); return this }
  write(name, id, data) {
    if (data === null) this.table(name).delete(id)
    else this.table(name).set(id, { ...copy(data), _id: id })
    const key = name + '/' + id
    this.versions.set(key, (this.versions.get(key) || 0) + 1)
  }
  collection(name, tx) {
    const db = this
    return {
      doc(id) {
        assert.equal(typeof id, 'string')
        return {
          async get() {
            const key = name + '/' + id
            if (tx && !tx.reads.has(key)) tx.reads.set(key, db.versions.get(key) || 0)
            return { data: copy(db.table(name).get(id) || null) }
          },
          async set({ data }) { if (tx) tx.writes.push([name, id, copy(data)]); else db.write(name,id,data) },
          async update({ data }) {
            const existing = db.table(name).get(id)
            assert.ok(existing, 'Cannot update missing document')
            const next = { ...copy(existing), ...copy(data) }
            if (tx) tx.writes.push([name,id,next]); else db.write(name,id,next)
          },
          async remove() { if (tx) tx.writes.push([name,id,null]); else db.write(name,id,null) }
        }
      },
      where(filter) {
        assert.ok(!tx, 'Transactions must not use where queries')
        let order, size=100
        const result = () => {
          const rows=[...db.table(name).values()].filter(r=>matches(r,filter))
          if(order) rows.sort((a,b)=>a[order].localeCompare(b[order]))
          return rows
        }
        const query = {
          orderBy(key) { order=key;return query },
          limit(n) { size=n;return query },
          async get() { return { data: copy(result().slice(0,size)) } },
          async count() { return { total: result().length } },
          async remove() { for(const row of result())db.write(name,row._id,null) }
        }
        return query
      }
    }
  }
  async runTransaction(callback) {
    for(let attempt=0;attempt<30;attempt++) {
      const tx = { reads:new Map(), writes:[] }
      const result = await callback({ collection: name => this.collection(name,tx) })
      if([...tx.reads].some(([key,version])=>(this.versions.get(key)||0)!==version)) {
        this.retries++
        continue
      }
      for(const [name,id,data]of tx.writes)this.write(name,id,data)
      return result
    }
    throw Error('Transaction retry limit')
  }
}
module.exports = { FakeDB }
