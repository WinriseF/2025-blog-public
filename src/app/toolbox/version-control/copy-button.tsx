import { Copy } from 'lucide-react'
import { copyToClipboard } from '@/lib/copy-to-clipboard'

export function CopyButton({ text, title, className }: { text?: string; title: string; className: string }) {
	function copy() {
		if (text !== undefined) void copyToClipboard(text)
	}
	return (
		<button type='button' title={title} aria-label={title} className={className} disabled={text === undefined} onClick={copy}>
			<Copy size={14} />
		</button>
	)
}
