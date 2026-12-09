'use client'

import { toast } from 'sonner'
import { useEffect, useState } from 'react'
import { useLocalFiles } from '@/hooks/use-local-files'
import { subscribeVersionControlCallbacks } from '@/lib/version-control/launch-client'
import { useVersionControlStore } from '@/lib/version-control/store'
import { RepositoryCandidatePicker } from './repository-candidate-picker'
import { RepositoryLaunch } from './repository-launch'
import { useWorkspaceFiles } from './use-workspace-files'
import { Workbench } from './workbench'

export function VersionControlClient() {
	const [supported, setSupported] = useState(false)
	const files = useWorkspaceFiles()
	const access = useLocalFiles('version-control', ({ source }, _signal, automatic) => {
		const store = useVersionControlStore.getState()
		if (automatic && (store.repository || store.loading || store.connection !== 'idle')) return false
		return store.openLocalSource(source)
	}, files.guard)
	const directory = useVersionControlStore(state => state.browserDirectory)
	const repository = useVersionControlStore(state => state.repository)
	const error = useVersionControlStore(state => state.error)
	useEffect(() => {
		if (error) toast.error(error, { id: 'version-control-error' })
	}, [error])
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

	return (
		<>
			{directory || repository ? <Workbench files={files} access={access} /> : <RepositoryLaunch supported={supported} access={access} />}
			<RepositoryCandidatePicker />
		</>
	)
}
