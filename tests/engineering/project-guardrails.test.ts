import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const cwd = process.cwd()
const text = (path: string) => readFileSync(resolve(cwd, path), 'utf8')

describe('project engineering guardrails', () => {
  it('keeps test suites and browser regressions under the root tests directory', () => {
    const misplaced: string[] = []
    const ignored = new Set(['.git', '.next', 'node_modules', 'coverage', 'dist', 'out'])
    function scan(dir: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = resolve(dir, entry.name)
        if (entry.isDirectory()) {
          if (ignored.has(entry.name) || path === resolve(cwd, 'tests')) continue
          if (['test', 'tests', '__tests__'].includes(entry.name)) misplaced.push(path)
          else scan(path)
        } else if (/\.(test|spec|browser)\.[cm]?[jt]sx?$/.test(entry.name)) {
          misplaced.push(path)
        }
      }
    }
    scan(cwd)
    expect(misplaced).toEqual([])
  })

  it('POLICY: package scripts expose a full-project test command, not only Codex Session tests', () => {
    const pkg = JSON.parse(text('package.json')) as { scripts?: Record<string, string> }
    const scripts = pkg.scripts || {}
    const candidates = Object.entries(scripts).filter(([name]) => name === 'test' || name === 'test:full' || name === 'check')
    expect(candidates.length).toBeGreaterThan(0)
    expect(candidates.some(([, command]) => /vitest/.test(command) && !/tests\/codex-session\b/.test(command))).toBe(true)
  })
})
