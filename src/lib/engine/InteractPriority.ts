export type InteractAction = 'dismount' | 'mount' | 'city' | 'bot' | 'osm-inspect' | 'osm-close' | 'none';

export interface InteractCandidateInput {
	isMounted: boolean;
	nearVehicleDistM: number | null;
	hasCityPrompt: boolean;
	hasFocusedBot: boolean;
	hasOsmAimTarget: boolean;
	hasOpenOsmInspect: boolean;
}

/**
 * Deterministic `[E]` / touch interact priority resolver.
 * Guarantees mounted players ALWAYS dismount first and nearby vehicles beat bots/building inspect.
 */
export function resolveInteractPriority(input: InteractCandidateInput): InteractAction {
	if (input.isMounted) return 'dismount';
	if (input.nearVehicleDistM !== null && input.nearVehicleDistM <= 3.8) return 'mount';
	if (input.hasCityPrompt) return 'city';
	if (input.hasFocusedBot) return 'bot';
	if (input.hasOsmAimTarget) return 'osm-inspect';
	if (input.hasOpenOsmInspect) return 'osm-close';
	return 'none';
}
