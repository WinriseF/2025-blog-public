import { ToolPageShell } from '../tool-page-shell'
import { CurrencyTool } from './currency-tool'

export const metadata = { title: '汇率换算' }

export default function Page() {
	return <ToolPageShell compact><CurrencyTool /></ToolPageShell>
}
