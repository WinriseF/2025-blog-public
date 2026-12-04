// Spreadsheet clipboard text uses quoted fields for embedded tabs and newlines.
export function clipboardGrid(text: string): string[][] | undefined {
	if (!/[\t\r\n]/.test(text)) return
	const rows: string[][] = [[]]
	let field = '', quoted = false, endedRow = false
	const source = text.replace(/\r\n?/g, '\n')
	for (let i = 0; i < source.length; i++) {
		const ch = source[i]
		endedRow = false
		if (quoted && ch === '"' && source[i + 1] === '"') {
			field += '"'
			i++
		} else if (ch === '"' && (quoted || !field)) quoted = !quoted
		else if (!quoted && (ch === '\t' || ch === '\n')) {
			rows.at(-1)!.push(field)
			field = ''
			if (ch === '\n') { rows.push([]); endedRow = true }
		} else field += ch
	}
	if (quoted) return
	if (endedRow) rows.pop()
	else rows.at(-1)!.push(field)
	return rows.length > 1 || rows[0]?.length > 1 ? rows : undefined
}

export function encodeCell(text: string) {
	return text.replace(/\n/g, '<br>').replace(/(\\*)\|/g, (_, slashes: string) => slashes + slashes + '\\|')
}
