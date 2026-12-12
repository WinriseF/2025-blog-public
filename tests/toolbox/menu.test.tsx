import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ActionMenu } from '@/components/ui/action-menu'
import { SelectMenu } from '@/components/ui/select-menu'

it('disables empty selectors and menus without available actions', () => {
	const select = renderToStaticMarkup(<SelectMenu ariaLabel='类型' options={[]} value='' onChange={() => {}} />)
	const action = renderToStaticMarkup(<ActionMenu ariaLabel='操作' actions={[{ label: '保存', disabled: true, onSelect: () => {} }]} />)
	for (const html of [select, action]) {
		expect(html).toMatch(/<button[^>]* disabled/)
		expect(html).toContain('aria-expanded="false"')
		expect(html).not.toContain('aria-activedescendant')
	}
})
