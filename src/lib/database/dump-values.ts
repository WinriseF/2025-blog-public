import type { ColumnInfo } from './types'
import type { DumpSyntax } from './dump-reader'

type Value = string | null | Uint8Array

export function storageType(col: ColumnInfo) {
	if (/\[\]$/.test(col.type)) return 'TEXT'
	if (/^(decimal|numeric|dec|fixed)\b|^bigint\b.*\bunsigned\b/i.test(col.type)) return 'TEXT COLLATE dump_number'
	if (/^(tinyint|smallint|mediumint|int|integer|bigint|int[248]|\w*serial)\b/i.test(col.type)) return 'INTEGER'
	if (/^(real|float[48]?|double)\b/i.test(col.type)) return 'REAL'
	if (/^(bytea|\w*blob|(?:var)?binary)\b/i.test(col.type)) return 'BLOB'
	return 'TEXT'
}

// Compare decimal digit strings without converting their significands to doubles.
export function compareNumeric(a: string, b: string): number {
	const parts = (s: string) => {
		const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(s)
		if (!m) return null
		const all = m[2] + (m[3] || ''), digits = all.replace(/^0+/, '')
		return { sign: digits ? (m[1] === '-' ? -1 : 1) : 0, exponent: m[2].length - (all.length - digits.length) + Number(m[4] || 0), digits: digits.replace(/0+$/, '') }
	}
	const x = parts(a), y = parts(b)
	if (!x || !y) {
		const rank = (s: string, numeric: boolean) => numeric ? 0 : /^-inf/i.test(s) ? -1 : /^\+?inf/i.test(s) ? 1 : 2
		return rank(a, !!x) - rank(b, !!y) || (a < b ? -1 : a > b ? 1 : 0)
	}
	return x.sign - y.sign || x.sign * (Math.sign(x.exponent - y.exponent) || (x.digits < y.digits ? -1 : x.digits > y.digits ? 1 : 0))
}

const mysqlEscape: Record<string, string> = { '0': '\0', b: '\b', n: '\n', r: '\r', t: '\t', Z: '\x1a', '%': '\\%', '_': '\\_' }
const pgEscape: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }

function unescapePg(text: string, unicode = false) {
	const pattern = /(?:\\(?:[0-7]{1,3}|x[\da-fA-F]{1,2}))+|\\([\s\S])/g
	const escapes = unicode ? new RegExp('\\\\(?:u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8})|' + pattern.source, 'g') : pattern
	return text.replace(escapes, (s, char: string | undefined) => {
		if (char !== undefined) return pgEscape[char] ?? char
		if (unicode && /^\\[uU]/.test(s)) return String.fromCodePoint(parseInt(s.slice(2), 16))
		const bytes = s.slice(1).split('\\').map((n: string) => n[0] === 'x' ? parseInt(n.slice(1), 16) : parseInt(n, 8))
		return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
	})
}

function bytes(hex: string) {
	if (hex.length % 2 || /[^\da-f]/i.test(hex)) throw new Error('无效的十六进制二进制值')
	return Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16))
}

export function literal(raw: string, syntax: DumpSyntax): Value {
	if (/^NULL$/i.test(raw)) return null
	if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return raw
	if (/^(true|false)$/i.test(raw)) return raw.toLowerCase()
	if (/^0x[\da-f]+$/i.test(raw)) return bytes(raw.slice(2))
	if (/^x'[\da-f]*'$/i.test(raw)) return bytes(raw.slice(2, -1))
	if (syntax.dialect === 'PostgreSQL') raw = raw.replace(/::(?:text|character varying|varchar)\s*$/i, '')
	const bit = /^b'([01]+)'$/i.exec(raw)
	if (bit && syntax.dialect === 'MySQL') {
		const hex = BigInt('0b' + bit[1]).toString(16)
		return bytes(hex.padStart(Math.ceil(bit[1].length / 8) * 2, '0'))
	}
	const match = /^(_binary|_[a-z0-9]+|E|N)?(['"])([\s\S]*)\2$/i.exec(raw)
	if (!match || (match[2] === '"' && syntax.dialect !== 'MySQL')) throw new Error('不支持的数据表达式：' + raw.slice(0, 70))
	const q = match[2], escaped = syntax.backslash || match[1]?.toUpperCase() === 'E'
	const special = new RegExp(escaped ? `\\\\[\\s\\S]|${q}${q}|${q}` : `${q}${q}|${q}`, 'g')
	let value = match[3].replace(special, token => {
		if (token === q) throw new Error('字符串后出现不支持的表达式')
		if (token[0] === q) return q
		return syntax.dialect === 'MySQL' ? mysqlEscape[token[1]] ?? token[1] : token
	})
	if (escaped && syntax.dialect === 'PostgreSQL') value = unescapePg(value, true)
	return match[1]?.toLowerCase() === '_binary' ? new TextEncoder().encode(value) : value
}

export function copyValue(raw: string): Value {
	return raw === '\\N' ? null : unescapePg(raw)
}

export function typedValue(value: Value, column: ColumnInfo): Value {
	if (typeof value === 'string' && /^bytea$/i.test(column.type)) {
		if (value.startsWith('\\x')) return bytes(value.slice(2).replace(/\s+/g, ''))
		const result: number[] = []
		for (let i = 0; i < value.length; i++) {
			if (value[i] !== '\\') result.push(value.charCodeAt(i))
			else if (value[++i] === '\\') result.push(92)
			else {
				const octet = value.slice(i, i + 3)
				if (!/^[0-3][0-7]{2}$/.test(octet)) throw new Error('无效的 bytea 转义')
				result.push(parseInt(octet, 8))
				i += 2
			}
		}
		return Uint8Array.from(result)
	}
	return value
}
