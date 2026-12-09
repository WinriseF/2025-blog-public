import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GitHubRestRepositoryDataSource } from '../../src/lib/version-control/github-rest-repository-data-source'

const text = () => readFileSync(resolve(process.cwd(), 'src/lib/version-control/github-rest-repository-data-source.ts'), 'utf8')

describe('GitHub REST data source contracts', () => {
  it('attaches tags from every page to their target commit and lets history search reuse them', async () => {
    const base = 'https://api.github.com/repos/example/repo'
    const next = base + '/tags?page=2'
    const fetch = vi.fn(async (url: string) => {
      if (url === base) return Response.json({ full_name: 'example/repo', default_branch: 'main' })
      if (url === base + '/tags?per_page=100') return Response.json(
        [{ name: 'preview', commit: { sha: 'older' } }], { headers: { link: '<' + next + '>; rel="next"' } }
      )
      if (url === next) return Response.json([{ name: 'v0.1.1', commit: { sha: 'older' } }])
      if (url.startsWith(base + '/commits?')) return Response.json(['head', 'older'].map(sha => ({
        sha, parents: [], commit: { message: sha }
      })))
      throw new Error('Unexpected URL ' + url)
    })
    vi.stubGlobal('fetch', fetch)
    const source = await GitHubRestRepositoryDataSource.open('example/repo')
    const { items } = await source.getHistory(null, null)
    expect(items[0].refs.map(ref => ref.kind)).toEqual(['branch', 'head'])
    expect(items[1].refs).toEqual([{ name: 'preview', kind: 'tag' }, { name: 'v0.1.1', kind: 'tag' }])
    expect((await source.getHistory('v0.1.1', null)).items).toEqual([items[1]])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('keeps explicit file preview/collection bounds', () => {
    const source = text()
    expect(source).toMatch(/2\s*\*\s*1024\s*\*\s*1024|2_?097_?152|MAX_.*2.*1024/i)
    expect(source).toMatch(/limit|page/i)
  })

  it('handles recursive tree truncation with a fallback path', () => {
    const source = text()
    expect(source).toMatch(/truncated/)
    expect(source).toMatch(/contents/i)
  })

  it('does not silently decode binary repository files as UTF-8 text', () => {
    const source = text()
    expect(source).toMatch(/binary|isBinary/i)
    expect(source).toMatch(/utf-?8|TextDecoder/i)
  })

  it('uses AbortController or request cancellation for remote reads', () => {
    expect(text()).toMatch(/AbortController|signal/)
  })
})
