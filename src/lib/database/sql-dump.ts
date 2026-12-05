import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { DumpReader, dumpParts, type DumpSyntax, type DumpDialect } from './dump-reader'
import { alterTable, columnNamed, columns, dialectTokens } from './dump-schema'
import { compareNumeric, copyValue, literal, storageType, typedValue } from './dump-values'
import { quoteIdentifier as quote, type DatabaseObject, type TableStructure } from './types'

function detectDialect(sample: string): DumpDialect {
	if (/^-- MySQL dump|(?:Source|Target) Server Type\s*:\s*MySQL/im.test(sample)) return 'MySQL'
	if (/PostgreSQL database dump|Source Server Type\s*:\s*PostgreSQL|^\s*(COPY\s+.+FROM stdin|SET (?:search_path|statement_timeout|client_encoding)|CREATE SCHEMA|\\restrict\s)|CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.|")/im.test(sample)) return 'PostgreSQL'
	return 'MySQL'
}

export function* decodeDump(file: File, progress: (bytes: number) => void) {
	const reader = new FileReaderSync(), chunk = 256 * 1024
	const bom = new Uint8Array(reader.readAsArrayBuffer(file.slice(0, 2)))
	const encoding = bom[0] === 255 && bom[1] === 254 ? 'utf-16le' : bom[0] === 254 && bom[1] === 255 ? 'utf-16be' : 'utf-8'
	const decoder = new TextDecoder(encoding, { fatal: true })
	for (let offset = 0; offset < file.size; offset += chunk) {
		const end = Math.min(file.size, offset + chunk)
		yield decoder.decode(reader.readAsArrayBuffer(file.slice(offset, end)), { stream: end < file.size })
		progress(end)
	}
}

type DumpTable = TableStructure & { type: DatabaseObject['type'] }

export function registerDumpCollation(sqlite: Sqlite3Static, db: Database) {
	const decoder = new TextDecoder()
	const numberText = (at: number, length: number) => decoder.decode(sqlite.wasm.heap8u().subarray(at, at + length))
	db.checkRc(sqlite.capi.sqlite3_create_collation_v2(db.pointer!, 'dump_number', sqlite.capi.SQLITE_UTF8, 0,
		(_, na, a, nb, b) => compareNumeric(numberText(a, na), numberText(b, nb)), 0))
}

export async function importDump(sqlite: Sqlite3Static, db: Database, chunks: Iterator<string>) {
	const reader = new DumpReader(chunks)
	const dialect = detectDialect(reader.peek(64 * 1024))
	const syntax: DumpSyntax = { dialect, backslash: dialect === 'MySQL' }
	const tokens = await dialectTokens(dialect)
	const structures = new Map<string, DumpTable>()
	let schema = dialect === 'PostgreSQL' ? 'public' : ''
	let writer: ReturnType<typeof prepareRows> | undefined
	registerDumpCollation(sqlite, db)
	function define(name: string, type: DumpTable['type'], sql: string) {
		const table: DumpTable = { type, columns: [], indexes: [], foreignKeys: [], sql }
		structures.set(name, table)
		return table
	}
	function structure(name: string) {
		const found = structures.get(name)
		if (!found) throw new Error('缺少表定义：' + name)
		return found
	}
	function prepareRows(sql: string, copy: boolean) {
		const t = tokens(sql)
		if (copy) t.need('COPY')
		else { t.need('INSERT'); t.need('INTO') }
		const name = t.name(schema), table = structure(name)
		// PostgreSQL COPY's implicit column list excludes generated columns.
		const names = t.next === '(' ? t.ids() : table.columns.filter(c => !copy || c.hidden < 2).map(c => c.name)
		if (new Set(names).size !== names.length) throw new Error('导入字段重复：' + name)
		if (copy) { t.need('FROM'); t.need('STDIN') }
		if (t.next) throw new Error('不支持的数据导入选项：' + t.next)
		const fields = names.map(id => columnNamed(table, id))
		// Bind omitted columns from literal source defaults. Refuse to invent the
		// result of source-engine expressions such as nextval() or now().
		const missing = table.columns.filter(col => !names.includes(col.name))
		const missingGenerated = missing.find(col => col.hidden >= 2)
		const generatedError = (col: string) => new Error('导出文件未提供生成列 ' + name + '.' + col + ' 的值，无法准确还原')
		const defaults = missing.map(col => {
			if (col.hidden >= 2) return null // Empty COPY blocks contain no missing values.
			if (col.dflt_value !== null) return typedValue(literal(col.dflt_value, syntax), col)
			if (col.notnull || col.pk) throw new Error('缺少字段值 ' + name + '.' + col.name)
			return null
		})
		const all = [...names, ...missing.map(col => col.name)]
		const statement = db.prepare('INSERT INTO ' + quote(name) + '(' + all.map(quote).join(',') + ') VALUES (' + all.map(() => '?').join(',') + ')')
		const decode = copy ? copyValue : (value: string) => literal(value, syntax)
		function append(row: string[]) {
			if (missingGenerated) throw generatedError(missingGenerated.name)
			if (row.length !== fields.length) throw new Error('数据列数与字段数不一致')
			statement.bind(row.map((value, i) => {
				if (!copy && fields[i].hidden >= 2 && /^DEFAULT$/i.test(value)) throw generatedError(fields[i].name)
				return typedValue(decode(value), fields[i])
			}).concat(defaults)).stepReset()
		}
		return { sql, statement, append }
	}
	function importStatement(sql: string) {
		if (/^SET\s+/i.test(sql)) {
			const mode = /(?:^SET\s+|,\s*)(?:SESSION\s+)?(?:@@(?:SESSION\.)?)?SQL_MODE\s*=\s*'([^']*)'/i.exec(sql)
			if (mode) syntax.backslash = !mode[1].toUpperCase().split(',').includes('NO_BACKSLASH_ESCAPES')
			if (/^SET standard_conforming_strings\s*=\s*/i.test(sql)) syntax.backslash = /\boff\b/i.test(sql)
			if (/^SET search_path\b/i.test(sql)) {
				const t = tokens(sql)
				t.pos = 2
				if (!t.take('=')) t.need('TO')
				schema = t.id()
			}
			return
		}
		if (/^COMMENT ON (?:TABLE|VIEW|COLUMN)\s/i.test(sql)) {
			const t = tokens(sql)
			t.pos = 2
			const column = t.take('COLUMN')
			if (!column) t.pos++
			structure(t.name(schema, column)).sql += ';\n' + sql
			return
		}
		if (/^(?:BEGIN|COMMIT|START TRANSACTION|LOCK TABLES|UNLOCK TABLES|(?:CREATE|ALTER|DROP) (?:DATABASE|SCHEMA|EXTENSION|SEQUENCE|TYPE|DOMAIN|FUNCTION|PROCEDURE|TRIGGER)\b|COMMENT ON|GRANT|REVOKE)\b/i.test(sql) ||
			/^SELECT\s+(?:pg_catalog\.)?(?:set_config|setval)\s*\(/i.test(sql)) return
		const t = tokens(sql)
		if (t.take('USE')) { schema = t.id(); return }
		if (t.take('CREATE')) {
			if (t.take('OR')) t.need('REPLACE')
			if (t.take('TABLE')) {
				const optional = t.take('IF')
				if (optional) { t.need('NOT'); t.need('EXISTS') }
				const name = t.name(schema)
				if (optional && structures.has(name)) return
				const table = define(name, 'table', sql)
				columns(table, t, schema)
				if (t.words.slice(t.pos).some(w => /^(?:SELECT|INHERITS)$/i.test(w))) throw new Error('不支持派生表：' + name)
				const definitions = table.columns.map(c => quote(c.name) + ' ' + storageType(c))
				db.exec('CREATE TABLE ' + quote(name) + '(' + definitions.join(',') + ')')
				return
			}
			const unique = t.take('UNIQUE')
			if (t.take('INDEX')) {
				const name = t.name('')
				t.need('ON'); t.take('ONLY')
				const table = structure(t.name(schema))
				table.indexes.push({ name, unique: +unique, origin: 'c', partial: Number(t.words.some(w => w.toUpperCase() === 'WHERE')) })
				table.sql += ';\n' + sql
				return
			}
			// mysqldump can prefix VIEW with ALGORITHM, DEFINER and SQL SECURITY.
			const view = t.words.findIndex(w => w.toUpperCase() === 'VIEW')
			if (view >= 0) {
				t.pos = view + 1
				define(t.name(schema), 'view', sql)
				return
			}
			if (t.words.some(w => /^(?:TRIGGER|FUNCTION|PROCEDURE|EVENT)$/i.test(w))) return
		} else if (t.take('DROP') && (t.take('TABLE') || t.take('VIEW'))) {
			if (t.take('IF')) t.need('EXISTS')
			do {
				const name = t.name(schema)
				if (structures.get(name)?.type === 'table') db.exec('DROP TABLE ' + quote(name))
				structures.delete(name)
			} while (t.take(','))
			return
		} else if (t.take('ALTER') && t.take('TABLE')) {
			t.take('ONLY')
			alterTable(structure(t.name(schema)), t, schema, sql)
			return
		}
		throw new Error('不支持的导出语句：' + sql.slice(0, 100))
	}
	db.exec('BEGIN')
	try {
		for (const part of dumpParts(reader, syntax)) {
			if (part.kind === 'row') writer!.append(part.values)
			else if (part.kind === 'statement' || writer?.sql !== part.text) {
				writer?.statement.finalize()
				writer = undefined
				if (part.kind === 'statement') importStatement(part.text)
				else writer = prepareRows(part.text, part.kind === 'copy')
			}
		}
		if (!structures.size) throw new Error('文件中没有可浏览的表或视图')
		// pg_dump often adds composite keys after COPY. Build lookup indexes only
		// once every source constraint and row is known.
		const used = new Set(db.selectValues('SELECT lower(name) FROM sqlite_schema'))
		let serial = 0
		for (const [name, table] of structures) {
			const key = table.columns.filter(col => col.pk > 0).sort((a, b) => a.pk - b.pk)
			if (!key.length || table.type !== 'table') continue
			let index: string
			do { index = 'dump_pk_' + ++serial } while (used.has(index))
			db.exec('CREATE INDEX ' + quote(index) + ' ON ' + quote(name) + '(' + key.map(c => quote(c.name)).join(',') + ')')
		}
		db.exec('COMMIT')
		const objects = Array.from(structures, ([name, { type }]) => type === 'view' ? { name, type, definitionOnly: true } : { name, type })
		return { dialect, structures, objects }
	} catch (e) {
		if (!sqlite.capi.sqlite3_get_autocommit(db.pointer!)) db.exec('ROLLBACK')
		throw new Error('SQL 导入失败（第 ' + reader.line + ' 行）：' + (e instanceof Error ? e.message : String(e)))
	} finally { writer?.statement.finalize() }
}
