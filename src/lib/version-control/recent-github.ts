const key = 'toolbox-version-control:github'

// Keep only canonical owner/repo names returned by GitHub.
export function recentGitHub(change?: (names: string[]) => string[]): string[] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(key) || '[]')
		const names = Array.isArray(stored) ? stored.filter((name): name is string => typeof name === 'string') : []
		if (!change) return names
		const next = change(names)
		localStorage.setItem(key, JSON.stringify(next))
		return next
	} catch {
		return []
	}
}

export function rememberGitHub(name: string) {
	recentGitHub(names => [name, ...names.filter(previous => previous.toLowerCase() !== name.toLowerCase())])
}
