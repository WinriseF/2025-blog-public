import { routeTransitionEvent } from '@/lib/route-transition'

export function onRouterTransitionStart(url: string) {
	window.dispatchEvent(new CustomEvent(routeTransitionEvent, { detail: url }))
}
