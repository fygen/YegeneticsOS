import type { DaemonClass } from '../types.ts';
import type { ArchBiomeId } from './arch/ArchTerrainMath.ts';

export type BotQuestKind = 'purge-prisms' | 'compile-modules' | 'explore-biome' | 'courier-beacon';

export interface BotQuickActionResult {
	energyDelta: number;
	creditDelta: number;
	bufferDelta: number;
	speedBoostSec: number;
	shieldSec: number;
	scanTrigger: boolean;
	summaryKey: string;
}

export interface BotQuestState {
	kind: BotQuestKind;
	titleKey: string;
	progress: number;
	target: number;
	rewardCredits: number;
	rewardBuffer: number;
	targetBiome?: ArchBiomeId;
	beaconX?: number;
	beaconZ?: number;
}

export interface BotQuestCompletion {
	completed: true;
	kind: BotQuestKind;
	titleKey: string;
	credits: number;
	buffer: number;
}

const QUEST_ORDER: BotQuestKind[] = ['purge-prisms', 'compile-modules', 'explore-biome', 'courier-beacon'];

/**
 * Pure TS state machine powering both instant quick-ping bot buffs
 * and structured mini-quests + Buffer-to-Credit trades.
 */
export class BotQuestManager {
	private activeQuest: BotQuestState | null = null;
	private questSeq = 0;

	getActiveQuest(): BotQuestState | null {
		return this.activeQuest ? { ...this.activeQuest } : null;
	}

	clearQuest(): void {
		this.activeQuest = null;
	}

	/**
	 * Role-based immediate action when interacting (`[E]` / touch) with any Daemon.
	 */
	triggerQuickAction(daemonClass: DaemonClass): BotQuickActionResult {
		switch (daemonClass) {
			case 'crawler-guide':
				return {
					energyDelta: 35,
					creditDelta: 10,
					bufferDelta: 0,
					speedBoostSec: 0,
					shieldSec: 0,
					scanTrigger: true,
					summaryKey: 'bots.quick.guide'
				};
			case 'data-runner':
				return {
					energyDelta: 15,
					creditDelta: 15,
					bufferDelta: 0,
					speedBoostSec: 6.0,
					shieldSec: 0,
					scanTrigger: false,
					summaryKey: 'bots.quick.runner'
				};
			case 'garbage-collector':
				return {
					energyDelta: 20,
					creditDelta: 20,
					bufferDelta: 2,
					speedBoostSec: 0,
					shieldSec: 0,
					scanTrigger: false,
					summaryKey: 'bots.quick.gc'
				};
			case 'firewall-guard':
				return {
					energyDelta: 15,
					creditDelta: 10,
					bufferDelta: 0,
					speedBoostSec: 0,
					shieldSec: 12.0,
					scanTrigger: true,
					summaryKey: 'bots.quick.guard'
				};
			default:
				// cron-swarm
				return {
					energyDelta: 25,
					creditDelta: 15,
					bufferDelta: 1,
					speedBoostSec: 3.0,
					shieldSec: 0,
					scanTrigger: false,
					summaryKey: 'bots.quick.swarm'
				};
		}
	}

	/**
	 * Cycles or starts a specific mini-quest tailored to the player's position & biome.
	 */
	startQuest(
		preferredKind: BotQuestKind | 'next',
		playerX: number,
		playerZ: number,
		currentBiome: ArchBiomeId
	): BotQuestState {
		let kind: BotQuestKind;
		if (preferredKind === 'next') {
			kind = QUEST_ORDER[this.questSeq % QUEST_ORDER.length];
			this.questSeq += 1;
		} else {
			kind = preferredKind;
		}

		if (kind === 'purge-prisms') {
			this.activeQuest = {
				kind,
				titleKey: 'bots.quests.purgePrisms',
				progress: 0,
				target: 3,
				rewardCredits: 120,
				rewardBuffer: 4
			};
		} else if (kind === 'compile-modules') {
			this.activeQuest = {
				kind,
				titleKey: 'bots.quests.compileModules',
				progress: 0,
				target: 3,
				rewardCredits: 90,
				rewardBuffer: 2
			};
		} else if (kind === 'explore-biome') {
			const targetBiome: ArchBiomeId =
				currentBiome === 'ram-plains'
					? 'core-monoliths'
					: currentBiome === 'core-monoliths'
						? 'heap-waste'
						: currentBiome === 'heap-waste'
							? 'quarantine'
							: 'ram-plains';
			this.activeQuest = {
				kind,
				titleKey: 'bots.quests.exploreBiome',
				progress: 0,
				target: 1,
				rewardCredits: 100,
				rewardBuffer: 3,
				targetBiome
			};
		} else {
			const ang = (this.questSeq + 1) * 1.15;
			const dist = 54;
			this.activeQuest = {
				kind: 'courier-beacon',
				titleKey: 'bots.quests.courierBeacon',
				progress: 0,
				target: 1,
				rewardCredits: 110,
				rewardBuffer: 3,
				beaconX: Math.round(playerX + Math.cos(ang) * dist),
				beaconZ: Math.round(playerZ + Math.sin(ang) * dist)
			};
		}
		return { ...this.activeQuest };
	}

	recordPrismDecompiled(): BotQuestCompletion | null {
		if (!this.activeQuest || this.activeQuest.kind !== 'purge-prisms') return null;
		this.activeQuest.progress += 1;
		return this.checkFinish();
	}

	recordModuleCompiled(): BotQuestCompletion | null {
		if (!this.activeQuest || this.activeQuest.kind !== 'compile-modules') return null;
		this.activeQuest.progress += 1;
		return this.checkFinish();
	}

	recordPlayerPosition(x: number, z: number, biome: ArchBiomeId): BotQuestCompletion | null {
		if (!this.activeQuest) return null;
		if (this.activeQuest.kind === 'explore-biome' && this.activeQuest.targetBiome === biome) {
			this.activeQuest.progress = 1;
			return this.checkFinish();
		}
		if (
			this.activeQuest.kind === 'courier-beacon' &&
			this.activeQuest.beaconX !== undefined &&
			this.activeQuest.beaconZ !== undefined
		) {
			if (Math.hypot(x - this.activeQuest.beaconX, z - this.activeQuest.beaconZ) <= 5.5) {
				this.activeQuest.progress = 1;
				return this.checkFinish();
			}
		}
		return null;
	}

	private checkFinish(): BotQuestCompletion | null {
		if (!this.activeQuest || this.activeQuest.progress < this.activeQuest.target) return null;
		const done: BotQuestCompletion = {
			completed: true,
			kind: this.activeQuest.kind,
			titleKey: this.activeQuest.titleKey,
			credits: this.activeQuest.rewardCredits,
			buffer: this.activeQuest.rewardBuffer
		};
		this.activeQuest = null;
		return done;
	}

	tradeBuffer(currentBuffer: number): { ok: boolean; bufferCost: number; creditsGain: number; energyGain: number } {
		if (currentBuffer < 3) {
			return { ok: false, bufferCost: 3, creditsGain: 0, energyGain: 0 };
		}
		return { ok: true, bufferCost: 3, creditsGain: 60, energyGain: 50 };
	}
}
