import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { env } from './env';

/**
 * PostgreSQL (Neon / Supabase Free) Document Store Adapter with automatic
 * in-memory demo fallback when DATABASE_URL is not configured.
 *
 * Stores all collections in a single auto-created `lendcraft_documents` JSONB table
 * so the entire backend works on any free PostgreSQL provider (Neon, Supabase,
 * Vercel Postgres) with zero MongoDB dependency.
 */

type Doc = Record<string, any>;

let pgPool: Pool | null = null;
let initPromise: Promise<void> | null = null;
const memoryStore = new Map<string, Map<string, Doc>>();

function getMemCollection(name: string): Map<string, Doc> {
  let col = memoryStore.get(name);
  if (!col) {
    col = new Map<string, Doc>();
    memoryStore.set(name, col);
  }
  return col;
}

export function isMongoConfigured(): boolean {
  return Boolean(env.DATABASE_URL?.trim());
}

async function ensurePgPool(): Promise<Pool | null> {
  const url = env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: url,
      ssl: url.includes('localhost') || url.includes('127.0.0.1')
        ? undefined
        : { rejectUnauthorized: false },
      max: 5,
    });
  }
  if (!initPromise) {
    initPromise = (async () => {
      await pgPool!.query(`
        CREATE TABLE IF NOT EXISTS lendcraft_documents (
          collection TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (collection, doc_id)
        );
        CREATE INDEX IF NOT EXISTS idx_lendcraft_docs_collection
          ON lendcraft_documents (collection);
      `);
      console.info('[PostgreSQL] connected and ensured lendcraft_documents table');
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
  return pgPool;
}

function getByPath(obj: any, path: string): any {
  if (!obj || typeof obj !== 'object') return undefined;
  if (path in obj) return obj[path];
  return path.split('.').reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

function setByPath(obj: Doc, path: string, value: any): void {
  const parts = path.split('.');
  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function deleteByPath(obj: Doc, path: string): void {
  const parts = path.split('.');
  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur || typeof cur !== 'object') return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') {
    delete cur[parts[parts.length - 1]];
  }
}

function matchesFilter(doc: Doc, filter: Doc = {}): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(expected)) {
      if (!expected.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and' && Array.isArray(expected)) {
      if (!expected.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = key === '_id' ? (doc._id ?? doc.id) : getByPath(doc, key);
    if (expected instanceof RegExp) {
      if (typeof actual !== 'string' || !expected.test(actual)) return false;
      continue;
    }
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
      const ops = Object.keys(expected);
      if (ops.some((k) => k.startsWith('$'))) {
        for (const [op, val] of Object.entries(expected)) {
          if (op === '$eq' && actual !== val) return false;
          if (op === '$ne' && actual === val) return false;
          if (op === '$in' && (!Array.isArray(val) || !val.includes(actual))) return false;
          if (op === '$nin' && Array.isArray(val) && val.includes(actual)) return false;
          if (op === '$gt' && !(actual > (val as any))) return false;
          if (op === '$gte' && !(actual >= (val as any))) return false;
          if (op === '$lt' && !(actual < (val as any))) return false;
          if (op === '$lte' && !(actual <= (val as any))) return false;
          if (op === '$exists' && Boolean(actual !== undefined) !== Boolean(val)) return false;
          if (op === '$regex') {
            const re = val instanceof RegExp ? val : new RegExp(String(val), expected.$options || '');
            if (typeof actual !== 'string' || !re.test(actual)) return false;
          }
        }
        continue;
      }
    }
    if (Array.isArray(actual) && !Array.isArray(expected)) {
      if (!actual.includes(expected)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function applyUpdate(doc: Doc, update: Doc, isInsert = false): Doc {
  const next = structuredClone(doc);
  const hasOperators = Object.keys(update).some((k) => k.startsWith('$'));
  if (!hasOperators) {
    return structuredClone(update);
  }
  if (update.$set && typeof update.$set === 'object') {
    for (const [k, v] of Object.entries(update.$set)) {
      setByPath(next, k, v);
    }
  }
  if (isInsert && update.$setOnInsert && typeof update.$setOnInsert === 'object') {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      setByPath(next, k, v);
    }
  }
  if (update.$unset && typeof update.$unset === 'object') {
    for (const k of Object.keys(update.$unset)) {
      deleteByPath(next, k);
    }
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, v] of Object.entries(update.$inc)) {
      const cur = Number(getByPath(next, k) ?? 0);
      setByPath(next, k, cur + Number(v));
    }
  }
  if (update.$push && typeof update.$push === 'object') {
    for (const [k, v] of Object.entries(update.$push)) {
      const arr = Array.isArray(getByPath(next, k)) ? [...getByPath(next, k)] : [];
      arr.push(v);
      setByPath(next, k, arr);
    }
  }
  return next;
}

function extractDocId(doc: Doc): string {
  return String(doc._id ?? doc.id ?? randomUUID());
}

class PgDocumentCollection<T extends Doc = Doc> {
  constructor(private readonly name: string) {}

  private async loadAll(): Promise<T[]> {
    const pool = await ensurePgPool();
    if (!pool) {
      return Array.from(getMemCollection(this.name).values()).map((d) => structuredClone(d) as T);
    }
    const res = await pool.query<{ data: T }>(
      'SELECT data FROM lendcraft_documents WHERE collection = $1',
      [this.name],
    );
    return res.rows.map((r) => r.data);
  }

  private async saveDoc(doc: Doc): Promise<string> {
    const id = extractDocId(doc);
    const toStore: Doc = { ...doc, _id: doc._id ?? id, id: doc.id ?? id };
    const pool = await ensurePgPool();
    if (!pool) {
      getMemCollection(this.name).set(id, structuredClone(toStore));
      return id;
    }
    await pool.query(
      `INSERT INTO lendcraft_documents (collection, doc_id, data, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (collection, doc_id)
       DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      [this.name, id, JSON.stringify(toStore)],
    );
    return id;
  }

  private async removeByIds(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const pool = await ensurePgPool();
    if (!pool) {
      const col = getMemCollection(this.name);
      let count = 0;
      for (const id of ids) {
        if (col.delete(id)) count++;
      }
      return count;
    }
    const res = await pool.query(
      'DELETE FROM lendcraft_documents WHERE collection = $1 AND doc_id = ANY($2::text[])',
      [this.name, ids],
    );
    return res.rowCount ?? 0;
  }

  find(filter: Doc = {}, _options?: Doc) {
    let sortSpec: Record<string, number> | null = null;
    let skipCount = 0;
    let limitCount = 0;
    let projectionSpec: Record<string, number> | null = null;

    const cursor = {
      sort(spec: Record<string, number>) {
        sortSpec = spec;
        return cursor;
      },
      skip(n: number) {
        skipCount = Math.max(0, n);
        return cursor;
      },
      limit(n: number) {
        limitCount = Math.max(0, n);
        return cursor;
      },
      project(spec: Record<string, number>) {
        projectionSpec = spec;
        return cursor;
      },
      toArray: async (): Promise<T[]> => {
        const all = await this.loadAll();
        let matched = all.filter((d) => matchesFilter(d, filter));
        if (sortSpec) {
          const entries = Object.entries(sortSpec);
          matched.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = getByPath(a, field);
              const bv = getByPath(b, field);
              if (av === bv) continue;
              if (av == null) return dir >= 0 ? -1 : 1;
              if (bv == null) return dir >= 0 ? 1 : -1;
              return av > bv ? (dir >= 0 ? 1 : -1) : (dir >= 0 ? -1 : 1);
            }
            return 0;
          });
        }
        if (skipCount > 0) matched = matched.slice(skipCount);
        if (limitCount > 0) matched = matched.slice(0, limitCount);
        if (projectionSpec) {
          const includeKeys = Object.entries(projectionSpec).filter(([, v]) => v === 1).map(([k]) => k);
          const excludeKeys = Object.entries(projectionSpec).filter(([, v]) => v === 0).map(([k]) => k);
          matched = matched.map((doc) => {
            if (includeKeys.length > 0) {
              const out: Doc = {};
              for (const k of includeKeys) out[k] = doc[k];
              return out as T;
            }
            const out = { ...doc };
            for (const k of excludeKeys) delete out[k];
            return out as T;
          });
        }
        return matched;
      },
    };
    return cursor;
  }

  async findOne(filter: Doc = {}, options?: Doc): Promise<T | null> {
    let cursor = this.find(filter);
    if (options?.sort) cursor = cursor.sort(options.sort);
    const items = await cursor.limit(1).toArray();
    return items[0] ?? null;
  }

  async countDocuments(filter: Doc = {}): Promise<number> {
    const items = await this.find(filter).toArray();
    return items.length;
  }

  async insertOne(doc: Doc): Promise<{ insertedId: string; acknowledged: boolean }> {
    const id = await this.saveDoc(doc);
    return { insertedId: id, acknowledged: true };
  }

  async insertMany(docs: Doc[]): Promise<{ insertedCount: number; acknowledged: boolean }> {
    for (const d of docs) {
      await this.saveDoc(d);
    }
    return { insertedCount: docs.length, acknowledged: true };
  }

  async replaceOne(
    filter: Doc,
    replacement: Doc,
    options?: { upsert?: boolean },
  ): Promise<{ matchedCount: number; modifiedCount: number; upsertedId?: string }> {
    const existing = await this.findOne(filter);
    if (existing) {
      const id = extractDocId(existing);
      await this.saveDoc({ ...replacement, _id: id, id: replacement.id ?? id });
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (options?.upsert) {
      const id = await this.saveDoc(replacement);
      return { matchedCount: 0, modifiedCount: 0, upsertedId: id };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  }

  async updateOne(
    filter: Doc,
    update: Doc,
    options?: { upsert?: boolean },
  ): Promise<{ matchedCount: number; modifiedCount: number; upsertedId?: string }> {
    const existing = await this.findOne(filter);
    if (existing) {
      const updated = applyUpdate(existing, update, false);
      updated._id = existing._id ?? existing.id;
      await this.saveDoc(updated);
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (options?.upsert) {
      const base: Doc = {};
      for (const [k, v] of Object.entries(filter)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) base[k] = v;
      }
      const created = applyUpdate(base, update, true);
      const id = await this.saveDoc(created);
      return { matchedCount: 0, modifiedCount: 0, upsertedId: id };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  }

  async updateMany(
    filter: Doc,
    update: Doc,
  ): Promise<{ matchedCount: number; modifiedCount: number }> {
    const matches = await this.find(filter).toArray();
    for (const doc of matches) {
      const updated = applyUpdate(doc, update, false);
      updated._id = doc._id ?? doc.id;
      await this.saveDoc(updated);
    }
    return { matchedCount: matches.length, modifiedCount: matches.length };
  }

  async findOneAndUpdate(
    filter: Doc,
    update: Doc,
    options?: { upsert?: boolean; returnDocument?: 'before' | 'after'; includeResultMetadata?: boolean },
  ): Promise<any> {
    const existing = await this.findOne(filter);
    if (existing) {
      const updated = applyUpdate(existing, update, false);
      updated._id = existing._id ?? existing.id;
      await this.saveDoc(updated);
      const val = options?.returnDocument === 'before' ? existing : updated;
      return options?.includeResultMetadata ? { value: val } : val;
    }
    if (options?.upsert) {
      const base: Doc = {};
      for (const [k, v] of Object.entries(filter)) {
        if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) base[k] = v;
      }
      const created = applyUpdate(base, update, true);
      const id = await this.saveDoc(created);
      created._id = id;
      created.id = created.id ?? id;
      const val = options?.returnDocument === 'before' ? null : created;
      return options?.includeResultMetadata ? { value: val } : val;
    }
    return options?.includeResultMetadata ? { value: null } : null;
  }

  async deleteOne(filter: Doc): Promise<{ deletedCount: number }> {
    const existing = await this.findOne(filter);
    if (!existing) return { deletedCount: 0 };
    const deleted = await this.removeByIds([extractDocId(existing)]);
    return { deletedCount: deleted };
  }

  async deleteMany(filter: Doc = {}): Promise<{ deletedCount: number }> {
    const matches = await this.find(filter).toArray();
    const deleted = await this.removeByIds(matches.map((d) => extractDocId(d)));
    return { deletedCount: deleted };
  }

  async createIndex(_spec: any, _options?: any): Promise<string> {
    return `${this.name}_idx`;
  }
}

class PgDocumentDb {
  collection<T extends Doc = Doc>(name: string): PgDocumentCollection<T> {
    return new PgDocumentCollection<T>(name);
  }

  listCollections(_filter?: any, _options?: any) {
    return {
      toArray: async (): Promise<Array<{ name: string }>> => {
        const pool = await ensurePgPool();
        if (!pool) {
          return Array.from(memoryStore.keys()).map((name) => ({ name }));
        }
        const res = await pool.query<{ collection: string }>(
          'SELECT DISTINCT collection FROM lendcraft_documents',
        );
        return res.rows.map((r) => ({ name: r.collection }));
      },
    };
  }

  async command(cmd: Doc): Promise<Doc> {
    if (cmd?.ping) {
      const pool = await ensurePgPool();
      if (pool) await pool.query('SELECT 1');
      return { ok: 1 };
    }
    return { ok: 1 };
  }
}

const dbInstance = new PgDocumentDb();

export async function getMongoDb(): Promise<any> {
  await ensurePgPool();
  return dbInstance;
}

export async function getCollection<T extends Doc = Doc>(name: string): Promise<any> {
  const database = await getMongoDb();
  return database.collection<T>(name);
}

export async function closeMongo(): Promise<void> {
  if (pgPool) {
    await pgPool.end().catch(() => undefined);
    pgPool = null;
    initPromise = null;
  }
}
