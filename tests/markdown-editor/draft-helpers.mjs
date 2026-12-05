// Inspect committed rows from outside the editor, including pending async checkpoints.
export function readDrafts(page) {
	return page.evaluate(async () => {
		const result = request => new Promise((resolve, reject) => {
			request.onsuccess = () => resolve(request.result)
			request.onerror = () => reject(request.error)
		})
		const db = await result(indexedDB.open('markdown-recovery'))
		try {
			const rows = await result(db.transaction('drafts').objectStore('drafts').getAll())
			return await Promise.all(rows.map(async ({ name, time, content, pending }) =>
				({ name, time, text: await content.text(), pending: pending?.value })))
		} finally { db.close() }
	})
}

export async function waitForDraft(page, matches) {
	const deadline = Date.now() + 8000
	do {
		const draft = (await readDrafts(page)).find(matches)
		if (draft) return draft
		await new Promise(resolve => setTimeout(resolve, 50))
	} while (Date.now() < deadline)
	throw new Error('Timed out waiting for a saved Markdown draft')
}

// Passed to page.evaluate or context.addInitScript.
export function failDraftWrites() {
	const put = IDBObjectStore.prototype.put
	IDBObjectStore.prototype.put = function (...args) {
		if (this.name === 'drafts') this.transaction.abort()
		return put.apply(this, args)
	}
}
