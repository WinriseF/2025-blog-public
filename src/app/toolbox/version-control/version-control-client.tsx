'use client'

import { useEffect, useState } from 'react'
import { useLocalFiles } from '@/hooks/use-local-files'
import { subscribeVersionControlCallbacks } from '@/lib/version-control/launch-client'
import { useVersionControlStore } from '@/lib/version-control/store'
import { RepositoryLaunch } from './repository-launch'
import { Workbench } from './workbench'

export function VersionControlClient() {
	const [supported, setSupported] = useState(false)
	const access = useLocalFiles('version-control')
	const directory = useVersionControlStore(state => state.browserDirectory)
	const repository = useVersionControlStore(state => state.repository)
	const connect = useVersionControlStore(state => state.connect)
	const disconnect = useVersionControlStore(state => state.disconnect)

	useEffect(() => {
		const navigatorWithData = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }
		const platform = navigatorWithData.userAgentData?.platform || navigator.platform
		setSupported(/^Win/i.test(platform) && !navigatorWithData.userAgentData?.mobile && 'WebTransport' in window)
		const unsubscribe = subscribeVersionControlCallbacks(callback => void connect(callback))
		const closeBridge = () => disconnect()
		window.addEventListener('pagehide', closeBridge)
		return () => {
			unsubscribe()
			window.removeEventListener('pagehide', closeBridge)
			disconnect()
		}
	}, [connect, disconnect])

	useEffect(() => {
		const workspace = access.current
		if (!workspace) return
		const store = useVersionControlStore.getState()
		if (workspace.automatic && (store.repository || store.loading || store.connection !== 'idle')) return
		store.openLocalSource(workspace.source)
	}, [access.current])

	return directory || repository ? <Workbench access={access} /> : <RepositoryLaunch supported={supported} access={access} />
}
