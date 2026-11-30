'use client'

import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react'
import { Toaster } from 'sonner'

export function SiteToaster() {
	const [host, setHost] = useState<HTMLDivElement | null>(null)
	useLayoutEffect(() => {
		const node = document.createElement('div')
		// Native modal dialogs make content outside them inert, including notifications.
		const place = () => {
			const parent = document.activeElement?.closest('dialog:modal') ?? document.querySelector('dialog:modal') ?? document.fullscreenElement ?? document.body
			if (node.parentElement === parent) return
			parent.append(node)
			observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'], childList: parent !== document.body })
		}
		const observer = new MutationObserver(records => {
			if (!node.isConnected || records.some(record => record.type === 'attributes' && record.target instanceof HTMLDialogElement)) place()
		})
		place()
		setHost(node)
		document.addEventListener('fullscreenchange', place)
		return () => {
			observer.disconnect()
			document.removeEventListener('fullscreenchange', place)
			node.remove()
		}
	}, [])

	return host && createPortal(
		<Toaster
			position='bottom-right'
			richColors
			icons={{
				success: <CircleCheckIcon className='size-4' />,
				info: <InfoIcon className='size-4' />,
				warning: <TriangleAlertIcon className='size-4' />,
				error: <OctagonXIcon className='size-4' />,
				loading: <Loader2Icon className='size-4 animate-spin' />
			}}
			style={{ '--border-radius': '12px' } as React.CSSProperties}
		/>,
		host
	)
}
