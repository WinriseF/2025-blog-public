import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import initSQLite, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { importDump } from '../../src/lib/database/sql-dump'
import { countSql, quoteIdentifier, tableSql } from '../../src/lib/database/types'
import { installReadOnlyPolicy, QueryCursor } from '../../src/lib/database/engine'

let sqlite: Sqlite3Static, db: Database
beforeEach(async () => {
	sqlite ||= await initSQLite()
	db = new sqlite.oo1.DB(':memory:')
})
afterEach(() => db.close())
function load(sql: string) {
	// Exercise delimiter, escape and multi-line COPY boundaries.
	return importDump(sqlite, db, (sql.match(/[\s\S]{1,9}/g) ?? [])[Symbol.iterator]())
}

describe('SQL dump viewer', () => {
	it('imports MySQL metadata, extended inserts and exact values into the existing query path', async () => {
		const result = await load([
			'/* Navicat Premium Data Transfer\nSource Server Type : MySQL */',
			'/*!40101 SET NAMES utf8mb4 */;',
			'CREATE TABLE `orders` (`id` bigint unsigned NOT NULL, price decimal(20,6), note text, photo blob, PRIMARY KEY (`id`), KEY `by_price` (price)) ENGINE=InnoDB;',
			"INSERT INTO orders VALUES (18446744073709551615,12345678901234.123456,'中文 ; (a),\\n\\'b', 0x00ff),(2,10.00,'',NULL),(3,2,NULL,NULL),(4,-12,NULL,NULL);",
			'DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END$$\nDELIMITER ;',
			'CREATE VIEW recent AS SELECT * FROM orders;'
		].join('\n'))
		expect(result.objects).toEqual([{ name: 'orders', type: 'table' }, { name: 'recent', type: 'view', definitionOnly: true }])
		const s = result.structures.get('orders')!
		expect(s.columns[0]).toMatchObject({ pk: 1, notnull: 1, type: 'bigint unsigned' })
		expect(s.columns[1].type).toBe('decimal(20,6)')
		expect(s.indexes[0].name).toBe('by_price')
		installReadOnlyPolicy(sqlite, db)
		const cursor = new QueryCursor(sqlite, db, () => ({ bytesRead: 0, readCalls: 0, maxOffset: 0, tempFiles: 0, wasmBytes: 0 }))
		const sorted = tableSql({ table: 'orders', sort: { column: 'price', desc: false }, offset: 0 })
		const rows = cursor.start(sorted.sql, sorted.bindings).rows
		expect(rows.map(row => row[1])).toEqual(['-12', '2', '10.00', '12345678901234.123456'])
		expect(rows[3]).toEqual(['18446744073709551615', '12345678901234.123456', "中文 ; (a),\n'b", { blobBytes: 2, preview: '00 ff' }])
		expect(rows[1][2]).toBe(null)
		expect(rows[2][2]).toBe('')
		const count = countSql({ table: 'orders', filter: { column: 'price', operator: 'gt', value: '9' } })
		expect(cursor.start(count.sql, count.bindings).rows).toEqual([[2]])
		expect(() => cursor.start('DELETE FROM orders')).toThrow()
		cursor.close()
	})
	it('reads pg_dump COPY text and schema-qualified Navicat inserts', async () => {
		const dump = String.raw`-- PostgreSQL database dump
\restrict sample
CREATE TABLE public."Item" (id bigint, note text, data bytea);
COPY public."Item" (id, note, data) FROM stdin;
9	中文\t\\N	\\x00ff
10		\N
11	\N	\N
\.
CREATE TABLE audit."Item" (id bigint);
INSERT INTO audit."Item" VALUES (9223372036854775807);
ALTER TABLE ONLY public."Item" ADD CONSTRAINT items_pkey PRIMARY KEY (id);
ALTER TABLE ONLY audit."Item" ADD CONSTRAINT fk FOREIGN KEY (id) REFERENCES public."Item"(id) ON DELETE CASCADE;
\unrestrict sample`
		const result = await load(dump)
		expect(result.dialect).toBe('PostgreSQL')
		expect(result.structures.get('public.Item')!.columns[0].pk).toBe(1)
		expect(result.structures.get('audit.Item')!.foreignKeys[0]).toMatchObject({ from: 'id', table: 'public.Item', to: 'id', on_delete: 'CASCADE' })
		expect(db.selectArrays('SELECT note, hex(data) FROM "public.Item" ORDER BY id')).toEqual([['中文\t\\N', '00FF'], ['', ''], [null, '']])
		expect(db.selectValue('SELECT id FROM ' + quoteIdentifier('audit.Item'))).toBe(BigInt('9223372036854775807'))
	})
	it.each([
		['CREATE TABLE orders(qty int, subtotal int AS (qty * 2) VIRTUAL);', 'INSERT INTO orders(qty) VALUES (3);'],
		['-- PostgreSQL database dump\nCREATE TABLE orders(qty integer, subtotal integer GENERATED ALWAYS AS (qty * 2) STORED);', 'COPY orders(qty) FROM stdin;\n3\n\\.\n'],
		['-- PostgreSQL database dump\nCREATE TABLE orders(qty integer, subtotal integer GENERATED ALWAYS AS (qty * 2) STORED);', 'COPY orders FROM stdin;\n3\n\\.\n'],
		['CREATE TABLE orders(qty int, subtotal int GENERATED ALWAYS AS (qty * 2) STORED);', 'INSERT INTO orders VALUES (3, DEFAULT);']
	])('reports missing generated values and keeps supplied values', async (ddl, insert) => {
		await expect(load(ddl + '\n' + insert)).rejects.toThrow(/orders\.subtotal/)
		const result = await load(ddl + '\nINSERT INTO orders VALUES (3,6);')
		const name = result.objects[0].name
		expect(db.selectValue('SELECT subtotal FROM ' + quoteIdentifier(name))).toBe(6)
	})
	it('builds composite primary-key indexes in source key order after post-data ALTER', async () => {
		await load(`-- PostgreSQL database dump
			CREATE TABLE public.pairs(a integer, b integer);
			INSERT INTO public.pairs VALUES(1,10),(2,10);
			ALTER TABLE ONLY public.pairs ADD CONSTRAINT pairs_pkey PRIMARY KEY (b,a);`)
		const plan = db.selectArrays('EXPLAIN QUERY PLAN SELECT * FROM "public.pairs" WHERE b=10 AND a=2')
		expect(String(plan)).toMatch(/SEARCH.*INDEX/)
		const index = db.selectValue("SELECT name FROM sqlite_schema WHERE type='index'")
		expect(db.selectArrays('PRAGMA index_info(' + quoteIdentifier(String(index)) + ')').map(row => row[2])).toEqual(['b', 'a'])
	})
	it('preserves the SQLite error when a full database automatically rolls back', async () => {
		db.exec('PRAGMA max_page_count=3')
		const dump = "CREATE TABLE big(v text); INSERT INTO big VALUES ('" + 'x'.repeat(32_768) + "');"
		await expect(load(dump)).rejects.toThrow(/SQLITE_FULL|disk is full/i)
		expect(db.selectValue("SELECT count(*) FROM sqlite_schema WHERE name='big'")).toBe(0)
	})
	it('shows schema-only exports and rejects incomplete data without publishing a partial database', async () => {
		await load('CREATE TABLE empty_table (name text);')
		expect(db.selectValue('SELECT count(*) FROM empty_table')).toBe(0)
		await expect(load("CREATE TABLE broken (v text); INSERT INTO broken VALUES ('ok'), (unknown_function());")).rejects.toThrow('SQL 导入失败')
		expect(db.selectValue("SELECT count(*) FROM sqlite_schema WHERE name='broken'")).toBe(0)
	})
})
