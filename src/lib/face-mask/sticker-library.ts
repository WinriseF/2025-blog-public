export type SavedSticker = { id: string; file: File }

async function stickerStore(mode: IDBTransactionMode) {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('toolbox-image-stickers', 1)
		request.onupgradeneeded = () => request.result.createObjectStore('stickers', { keyPath: 'id' })
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
	const store = db.transaction('stickers', mode).objectStore('stickers')
	db.close() // The active transaction can finish before the connection closes.
	return store
}

async function runRequest<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const store = await stickerStore(mode)
	return new Promise((resolve, reject) => {
		const request = operation(store)
		store.transaction.oncomplete = () => resolve(request.result)
		store.transaction.onabort = () => reject(store.transaction.error)
	})
}

export function listStickers(): Promise<SavedSticker[]> {
	return runRequest('readonly', store => store.getAll())
}

export async function saveSticker(sticker: SavedSticker) {
	await runRequest('readwrite', store => store.add(sticker))
}

export async function deleteSticker(id: string) {
	await runRequest('readwrite', store => store.delete(id))
}
