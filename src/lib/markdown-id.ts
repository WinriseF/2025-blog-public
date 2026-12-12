// Local network previews may not have secure-context crypto.randomUUID.
export function documentId() {
	return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
}
