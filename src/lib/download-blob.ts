export function downloadUrl(name: string, url: string) {
	const link = document.createElement('a')
	link.href = url
	link.download = name
	document.body.appendChild(link)
	link.click()
	link.remove()
}

export function downloadBlob(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob)
	downloadUrl(name, url)
	window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
