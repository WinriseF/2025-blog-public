import { createContext, useContext, useLayoutEffect } from 'react'

export const WorkbenchContext = createContext<((active: boolean) => void) | null>(null)

export function useWorkbenchLayout() {
	const setActive = useContext(WorkbenchContext)
	useLayoutEffect(() => {
		setActive?.(true)
		return () => setActive?.(false)
	}, [setActive])
}
