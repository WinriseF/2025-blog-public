export async function chooseMarkdownAction(page, name, menu = '更多操作') {
	await page.getByRole('button', { name: menu, exact: true }).click()
	await page.getByRole('menuitem', { name, exact: true }).click()
}
