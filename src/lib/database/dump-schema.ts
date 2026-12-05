import type { ColumnInfo, TableStructure } from './types'
import type { DumpDialect } from './dump-reader'

export async function dialectTokens(dialect: DumpDialect) {
	const parser = dialect === 'MySQL'
		? new (await import('dt-sql-parser/dist/parser/mysql')).MySQL()
		: new (await import('dt-sql-parser/dist/parser/postgresql')).PostgreSQL()
	return (sql: string) => {
		const lexer = parser.createLexer(sql)
		const words: string[] = []
		for (let token = lexer.nextToken(); token.type !== -1; token = lexer.nextToken()) {
			if (token.channel !== 1 && token.text) words.push(token.text)
		}
		return new Words(words, dialect)
	}
}

class Words {
	pos = 0
	constructor(readonly words: string[], readonly dialect: DumpDialect) {}
	get next() { return this.words[this.pos] ?? '' }
	take(word: string) {
		if (this.next.toUpperCase() !== word) return false
		this.pos++
		return true
	}
	need(word: string) {
		if (!this.take(word)) throw new Error('预期 ' + word + '，实际为 ' + this.next)
	}
	id() {
		const word = this.next
		this.pos++
		if (/^["`]/.test(word) && word.endsWith(word[0])) return word.slice(1, -1).replaceAll(word[0].repeat(2), word[0])
		if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(word)) throw new Error('无效的对象名称：' + word)
		return this.dialect === 'PostgreSQL' ? word.toLowerCase() : word
	}
	name(schema: string, column = false) {
		const path = [this.id()]
		while (this.take('.')) path.push(this.id())
		if (column) path.pop()
		if (path.length === 1 && schema) path.unshift(schema)
		return path.join('.')
	}
	expressionUntil(stop: RegExp, columnType = false) {
		const start = this.pos
		while (this.next && !stop.test(this.next)) {
			if (this.next === '(') this.list()
			else if (columnType && this.next.toUpperCase() === 'CHARACTER' && this.words[this.pos + 1]?.toUpperCase() === 'SET') break
			else this.pos++
		}
		return render(this.words.slice(start, this.pos))
	}
	// Split a definition list at its own depth, preserving nested type arguments.
	list(): Words[] {
		this.need('(')
		let level = 0, start = this.pos
		const parts: Words[] = []
		while (this.next) {
			const token = this.words[this.pos++]
			if (!level && (token === ',' || token === ')')) {
				parts.push(new Words(this.words.slice(start, this.pos - 1), this.dialect))
				if (token === ')') return parts
				start = this.pos
			} else if (token === '(') level++
			else if (token === ')') level--
		}
		throw new Error('字段列表未闭合')
	}
	ids() { return this.list().map(item => item.id()) }
}

function render(words: string[]) {
	return words.map((word, i) => {
		const tight = !i || /^[()[\],.]$/.test(word) || /^[(\[,.]$/.test(words[i - 1]) || word === '::' || words[i - 1] === '::'
		return tight ? word : ' ' + word
	}).join('')
}

export function columnNamed(table: TableStructure, name: string) {
	const column = table.columns.find(c => c.name === name)
	if (!column) throw new Error('找不到字段 ' + name)
	return column
}

function referenced(structure: TableStructure, columns: string[], tokens: Words, schema: string) {
	const table = tokens.name(schema)
	const refs = tokens.next === '(' ? tokens.ids() : []
	const key = { on_update: 'NO ACTION', on_delete: 'NO ACTION' }
	while (tokens.next) {
		if (!tokens.take('ON')) { tokens.pos++; continue }
		const kind = tokens.take('UPDATE') ? 'on_update' : (tokens.need('DELETE'), 'on_delete')
		const action = tokens.words[tokens.pos++].toUpperCase()
		key[kind] = ['NO', 'SET'].includes(action) ? action + ' ' + tokens.words[tokens.pos++].toUpperCase() : action
	}
	columns.forEach((from, i) => structure.foreignKeys.push({ from, table, to: refs[i] ?? null, ...key }))
}

function constraint(structure: TableStructure, t: Words, schema: string) {
	const name = t.take('CONSTRAINT') ? t.id() : ''
	if (t.take('PRIMARY')) {
		t.need('KEY')
		for (const [i, id] of t.ids().entries()) columnNamed(structure, id).pk = i + 1
	} else if (t.take('FOREIGN')) {
		t.need('KEY')
		if (t.next !== '(') t.id()
		const columns = t.ids()
		t.need('REFERENCES')
		referenced(structure, columns, t, schema)
	} else if (t.take('CHECK') || t.take('EXCLUDE')) {
		// The full constraint is available in the source DDL.
	} else {
		const unique = t.take('UNIQUE')
		t.take('FULLTEXT') || t.take('SPATIAL')
		if (!(t.take('KEY') || t.take('INDEX') || unique)) throw new Error('不支持的表约束 ' + t.next)
		const index = t.next === '(' ? name || render(t.words.slice(t.pos)) : t.id()
		structure.indexes.push({ name: index, unique: +unique, origin: unique ? 'u' : 'c', partial: 0 })
	}
}

export function columns(structure: TableStructure, t: Words, schema: string) {
	const constraints: Words[] = []
	for (const part of t.list()) {
		if (/^(?:PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|FULLTEXT|SPATIAL|CHECK|EXCLUDE)$/i.test(part.next)) {
			constraints.push(part)
			continue
		}
		const name = part.id()
		const type = part.expressionUntil(/^(NOT|NULL|DEFAULT|CONSTRAINT|PRIMARY|UNIQUE|REFERENCES|CHECK|COLLATE|COMMENT|AUTO_INCREMENT|GENERATED|AS|ON)$/i, true)
		if (!type) throw new Error('缺少字段类型 ' + name)
		const col: ColumnInfo = { cid: structure.columns.length, name, type, notnull: 0, pk: 0, hidden: 0, dflt_value: null }
		structure.columns.push(col)
		while (part.next) {
			if (part.take('NOT') && part.take('NULL')) col.notnull = 1
			else if (part.take('PRIMARY')) { part.need('KEY'); col.pk = 1 }
			else if (part.take('UNIQUE')) structure.indexes.push({ name, unique: 1, origin: 'u', partial: 0 })
			else if (part.take('GENERATED') || part.next.toUpperCase() === 'AS') {
				part.take('ALWAYS')
				if (part.take('BY')) part.need('DEFAULT')
				part.need('AS')
				if (!part.take('IDENTITY')) {
					part.list()
					// Match PRAGMA table_xinfo: virtual = 2, stored = 3.
					col.hidden = part.take('STORED') ? 3 : 2
				}
			} else if (part.take('REFERENCES')) referenced(structure, [name], part, schema)
			else if (part.take('DEFAULT')) {
				col.dflt_value = part.expressionUntil(/^(NOT|COMMENT|UNIQUE|PRIMARY|CHECK|COLLATE|REFERENCES|ON|CONSTRAINT|AUTO_INCREMENT)$/i)
			} else part.pos++
		}
	}
	for (const item of constraints) constraint(structure, item, schema)
}

export function alterTable(table: TableStructure, t: Words, schema: string, sql: string) {
	if (t.take('ADD')) constraint(table, t, schema)
	else if (t.take('ALTER')) {
		t.take('COLUMN')
		const col = columnNamed(table, t.id())
		if (t.take('SET')) {
			if (t.take('DEFAULT')) col.dflt_value = t.words.slice(t.pos).join(' ')
			else { t.need('NOT'); t.need('NULL'); col.notnull = 1 }
		} else if (t.take('ADD') && t.take('GENERATED')) {
			// pg_dump adds identity sequences after creating the table.
			col.notnull = 1
		} else throw new Error('不支持的 ALTER COLUMN：' + sql.slice(0, 100))
	} else if (!/^(OWNER|ENABLE|DISABLE)$/i.test(t.next)) throw new Error('不支持的 ALTER TABLE：' + sql.slice(0, 100))
	table.sql += ';\n' + sql
}
