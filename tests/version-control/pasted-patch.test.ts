import { expect, it } from 'vitest'
import { parsePastedPatch, pastedPreview } from '@/lib/version-control/pasted-patch'

const diff = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -2 +2 @@\n-old\n+new\n'
const base = 'first\nold\nlast\n'
const updated = base.replace('old', 'new')
const source = (content: string) => ({ openRepositoryFile: async (path: string) => ({ path, content, size: content.length }) })

it('reads Git paths and per-file counts, including binary and renamed files', () => {
	const files = parsePastedPatch(diff + 'diff --git a/x b/y\nsimilarity index 100%\nrename from x\nrename to y\ndiff --git a/icon b/icon\nBinary files a/icon and b/icon differ\n')
	expect(files.map(f => [f.path, f.status, f.additions, f.deletions, f.isBinary])).toEqual([
		['a', 'Modified', 1, 1, false], ['y','Renamed',0,0,false], ['icon','Modified',0,0,true]
	])
	expect(() => parsePastedPatch('1\t1\ta')).toThrow()
})

it.each([base, updated])('builds the full comparison with the file on either side', async content => {
	const [file] = parsePastedPatch(diff)
	expect(await pastedPreview(file, source(content), 'full')).toEqual({ original: base, modified: updated, mode: 'full' })
})

it('keeps patch-only viewing available if the local lines have moved', async () => {
	const [file] = parsePastedPatch(diff)
	const moved = source('extra\n' + updated)
	await expect(pastedPreview(file, moved, 'full')).rejects.toThrow('无法对应')
	expect((await pastedPreview(file, moved, 'patch')).original).toBe(diff)
})
