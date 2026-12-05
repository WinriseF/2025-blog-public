// SQL statements and COPY payloads share the same input stream. Keep only the
// current statement (or INSERT tuple), even for single-line extended inserts.
export type DumpDialect = 'MySQL' | 'PostgreSQL'
export type DumpSyntax = { dialect: DumpDialect; backslash: boolean }
type DumpPart =
	| { kind: 'statement' | 'insert' | 'copy'; text: string }
	| { kind: 'row'; values: string[] }

export class DumpReader {
	line = 1
	private buffer = ''
	private pos = 0
	private done = false
	constructor(private chunks: Iterator<string>) {}
	peek(n = 1) {
		while (!this.done && this.buffer.length - this.pos < n) {
			const next = this.chunks.next()
			this.buffer = this.buffer.slice(this.pos) + (next.value ?? '')
			this.pos = 0
			this.done = !!next.done
		}
		return this.buffer.slice(this.pos, this.pos + n)
	}
	take(n: number) {
		const text = this.peek(n)
		this.pos += text.length
		for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) this.line++
		return text
	}
	// Stop before the first matching character, crossing chunk boundaries.
	until(stop: RegExp) {
		let result = ''
		while (this.peek()) {
			stop.lastIndex = this.pos
			const match = stop.exec(this.buffer)
			result += this.take((match?.index ?? this.buffer.length) - this.pos)
			if (match) break
		}
		return result
	}
	readLine() {
		const line = this.until(/\n/g)
		this.take(1)
		return line.replace(/\r$/, '')
	}
}

function quoted(r: DumpReader, quote: string, escapes: boolean) {
	let text = r.take(quote.length)
	const stop = quote === "'" ? /['\\]/g : quote === '"' ? /["\\]/g : quote === '`' ? /[`\\]/g : /\$/g
	while (r.peek()) {
		text += r.until(stop)
		if (r.peek(quote.length) === quote) {
			text += r.take(quote.length)
			if (quote.length > 1 || r.peek() !== quote) return text
			text += r.take(1)
		} else if (r.peek()) {
			text += r.take(escapes && r.peek() === '\\' ? 2 : 1)
		}
	}
	throw new Error('字符串或标识符未闭合')
}

export function* dumpParts(r: DumpReader, syntax: DumpSyntax): Generator<DumpPart> {
	let sql = '', delimiter = ';', first = '', previous = ''
	let depth = 0, values: string[] = []
	let expecting: 'tuple' | 'comma' | undefined
	while (r.peek()) {
		const ch = r.peek(), pair = r.peek(2)
		if (!first && /\s/.test(ch)) { r.until(/\S/g); continue }
		if ((pair === '--' && (syntax.dialect === 'PostgreSQL' || !r.peek(3)[2]?.trim())) || (syntax.dialect === 'MySQL' && ch === '#')) {
			r.readLine()
			sql += first ? ' ' : ''
			continue
		}
		if (pair === '/*') {
			const versioned = syntax.dialect === 'MySQL' && r.peek(3) === '/*!'
			r.take(2)
			let comment = '', level = 1
			while (level && r.peek()) {
				comment += r.until(/[*/]/g)
				if (r.peek(2) === '*/') { level--; r.take(2) }
				else if (syntax.dialect === 'PostgreSQL' && r.peek(2) === '/*') { level++; r.take(2) }
				else comment += r.take(1)
			}
			if (level) throw new Error('注释未闭合')
			if (versioned) {
				const inner = comment.replace(/^!\d*\s*/, '')
				first ||= inner.trim().split(/\s/, 1)[0].toUpperCase()
				sql += ' ' + inner + ' '
			} else if (first) sql += ' '
			continue
		}
		if (r.peek(delimiter.length) === delimiter) {
			r.take(delimiter.length)
			if (expecting) {
				if (depth || expecting === 'tuple' || sql.trim()) throw new Error('INSERT 数据不完整或包含不支持的子句')
			} else if (sql.trim()) {
				yield { kind: first === 'COPY' ? 'copy' : 'statement', text: sql.trim() }
				if (first === 'COPY') {
					if (r.readLine().trim()) throw new Error('COPY 数据必须从下一行开始')
					for (;;) {
						if (!r.peek()) throw new Error('COPY 数据缺少结束标记')
						const line = r.readLine()
						if (line === '\\.') break
						yield { kind: 'row', values: line.split('\t') }
					}
				}
			}
			first = previous = sql = ''
			expecting = undefined
			continue
		}
		let token: string
		if (/\s/.test(ch)) token = r.until(/\S/g)
		else if (/[a-zA-Z_0-9]/.test(ch)) token = r.until(/[^a-zA-Z_0-9]/g)
		else if (ch === "'" || ch === '"' || ch === '`') token = quoted(r, ch, syntax.backslash || previous.toUpperCase() === 'E')
		else if (ch === '$' && syntax.dialect === 'PostgreSQL') {
			const tag = r.peek(256).match(/^\$(?:[a-zA-Z_][\w]*)?\$/)?.[0]
			token = tag ? quoted(r, tag, false) : r.take(1)
		} else token = r.take(1)
		if (!first) {
			if (token.toUpperCase() === 'DELIMITER') {
				delimiter = r.readLine().trim()
				if (!delimiter) throw new Error('缺少 DELIMITER 分隔符')
				continue
			}
			if (token === '\\') {
				if (/^(un)?restrict\s+\S+\s*$/.test(r.readLine())) continue
				throw new Error('不支持的 psql 指令')
			}
			first = token.toUpperCase()
		}
		if (first === 'INSERT' && !expecting && token.toUpperCase() === 'VALUES') {
			yield { kind: 'insert', text: sql.trim() }
			expecting = 'tuple'
			sql = ''
		} else if (expecting) {
			if (!depth) {
				if (token === '(' && expecting === 'tuple') { depth = 1; sql = ''; values = []; expecting = 'comma' }
				else if (token === ',' && expecting === 'comma') expecting = 'tuple'
				else if (token.trim()) throw new Error('不支持的 INSERT 子句：' + token)
			} else if (depth === 1 && (token === ',' || token === ')')) {
				values.push(sql.trim())
				sql = ''
				if (token === ')') { depth = 0; yield { kind: 'row', values } }
			} else {
				if (token === '(') depth++
				if (token === ')') depth--
				sql += token
			}
		} else sql += token
		previous = token
	}
	if (expecting && (depth || expecting === 'tuple')) throw new Error('INSERT 数据不完整')
	if (!expecting && sql.trim()) yield { kind: first === 'COPY' ? 'copy' : 'statement', text: sql.trim() }
}
