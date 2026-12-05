import type { Database, SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { createFileVfs } from './file-vfs'
import { installReadOnlyPolicy, QueryCursor } from './engine'
import {
	MAX_DATABASE_BYTES,
	quoteIdentifier,
	countSql,
	type DatabaseRequest,
	type DatabaseResponse,
	type DatabaseProgress,
	type DatabaseObject,
	type ColumnInfo,
	type TableStructure
} from './types'

let sqlite: Sqlite3Static
let db: Database | undefined
let pool: SAHPoolUtil | undefined
let vfs: ReturnType<typeof createFileVfs> | undefined
let structures: Map<string, TableStructure> | undefined
let cursor: QueryCursor | undefined

async function close() {
	cursor?.close()
	cursor = undefined
	structures = undefined
	db?.close()
	db = undefined
	vfs?.dispose()
	vfs = undefined
	if (pool) {
		await pool.removeVfs()
		pool = undefined
	}
}

async function execute(request: DatabaseRequest) {
	if (request.type === 'close') {
		await close()
		return null
	}
	if (request.type === 'open' || request.type === 'resume') {
		await close()
		const { session } = request
		const file = request.type === 'open' ? request.file : undefined
		const size = file?.size ?? (request.type === 'resume' ? request.size : 0)
		const binary = file && await file.slice(0, 16).text() === 'SQLite format 3\0'
		if (file && !size) throw new Error('文件为空。')
		if (binary && size > MAX_DATABASE_BYTES) throw new Error('请选择不超过 20 GB 的 SQLite 文件。')
		if (file && !binary && !/\.sql$/i.test(file.name)) throw new Error('文件不是普通 SQLite 数据库，或文件已加密。')
		if (!sqlite) {
			// Serve the matching official JS/WASM unchanged. Turbopack cannot bundle
			// the package's optional dynamic sub-worker URLs.
			const url = new URL('/toolbox/database/runtime/3.54.1-build1/index.mjs', self.location.origin).href
			const runtime = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as typeof import('@sqlite.org/sqlite-wasm')
			sqlite = await runtime.default()
		}
		const resume = request.type === 'resume'
		const options = { name: 'database-scratch', directory: `/database-viewer/${session}`, initialCapacity: 12,
			clearOnInit: !resume, preserveOnInitFailure: resume, forceReinitIfPreviouslyFailed: resume }
		for (let attempt = 0; ; attempt++) {
			try { pool = await sqlite.installOpfsSAHPoolVfs(options); break }
			catch (error) {
				// Chrome may still hold the old Worker's sync handles just after termination.
				if (!resume || !(error instanceof DOMException) || error.name !== 'NoModificationAllowedError' || attempt >= 8) throw error
				await new Promise(resolve => setTimeout(resolve, Math.min(50 * 2 ** attempt, 1000)))
			}
		}
		try {
			let dialect: 'MySQL' | 'PostgreSQL' | undefined
			let objects: DatabaseObject[] = []
			if (request.type === 'resume') {
				db = new sqlite.oo1.DB({ filename: '/import.sqlite', flags: 'r', vfs: pool.vfsName })
				const { registerDumpCollation } = await import('./sql-dump')
				registerDumpCollation(sqlite, db)
				structures = request.structures
			} else if (binary) {
				vfs = createFileVfs(sqlite, request.file, pool.vfsName)
				db = new sqlite.oo1.DB({ filename: 'file:/selected.sqlite?immutable=1', flags: 'r', vfs: vfs.name })
			} else {
				const { decodeDump, importDump } = await import('./sql-dump')
				db = new sqlite.oo1.DB({ filename: '/import.sqlite', flags: 'c', vfs: pool.vfsName })
				const dump = await importDump(sqlite, db, decodeDump(request.file, bytesRead => {
					self.postMessage({ id: request.id, bytesRead, total: size } satisfies DatabaseProgress)
				}))
				dialect = dump.dialect
				structures = dump.structures
				objects = dump.objects
			}
			installReadOnlyPolicy(sqlite, db)
			cursor = new QueryCursor(sqlite, db, () => ({ ...(vfs?.stats ?? { bytesRead: size, readCalls: 0, maxOffset: size, tempFiles: 0 }), wasmBytes: sqlite.wasm.heap8u().buffer.byteLength }))
			if (request.type === 'resume') return null
			if (binary) objects = db.selectObjects(
				"SELECT name, type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
			).map(row => ({ name: String(row.name), type: row.type === 'view' ? 'view' : 'table' }))
			return { name: request.file.name, size, version: sqlite.capi.sqlite3_libversion(), dialect, objects, structures }
		} catch (error) {
			if (!resume) await close()
			throw error
		}
	}
	if (!db || !cursor) throw new Error('请先打开数据库文件。')
	if (request.type === 'structure') {
		if (structures) return structures.get(request.table) ?? null
		const name = quoteIdentifier(request.table)
		return {
			columns: db.selectObjects(`PRAGMA table_xinfo(${name})`) as ColumnInfo[],
			indexes: db.selectObjects(`PRAGMA index_list(${name})`),
			foreignKeys: db.selectObjects(`PRAGMA foreign_key_list(${name})`),
			sql: db.selectValue('SELECT sql FROM sqlite_schema WHERE name=?', [request.table])
		} as TableStructure
	}
	if (request.type === 'query') return cursor.start(request.sql)
	if (request.type === 'next') return cursor.next()
	if (request.type === 'count') {
		const { sql, bindings } = countSql(request.query)
		return cursor.start(sql, bindings)
	}
	return cursor.tablePage(request.query)
}

let queue = Promise.resolve()
self.onmessage = (event: MessageEvent<DatabaseRequest>) => {
	queue = queue.then(async () => {
		const { id } = event.data
		let response: DatabaseResponse
		try {
			response = { id, ok: true, data: await execute(event.data) }
		} catch (error) {
			response = { id, ok: false, error: error instanceof Error ? error.message : '数据库操作失败。' }
		}
		self.postMessage(response)
	})
}
