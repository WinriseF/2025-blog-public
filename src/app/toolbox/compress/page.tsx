import { MediaCompressTool } from './media-compress-tool'

export default function Page() {
	return (
		<main className='mx-auto max-w-5xl px-3 pt-24 pb-12 text-sm sm:px-6 sm:pt-28'>
			<div className='border-border bg-article rounded-2xl border p-4 sm:p-7'>
				<MediaCompressTool />
			</div>
		</main>
	)
}
