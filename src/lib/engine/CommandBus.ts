import type { UserRole } from '../types.ts';
import type { SceneRuntime } from './SceneRuntime.ts';

export const ROLE_RANK: Record<UserRole, number> = {
	user: 0,
	vip: 1,
	admin: 2
};

const MAX_CHAIN_LENGTH = 8;

export interface CommandHost {
	getRole(): UserRole;
	isAdmin(): boolean;
	hasGrantedCommand(name: string): boolean;
	grantCommand(name: string): void;
	revokeCommand(name: string): void;
	revokeAllGrantedCommands(): void;
	getGrantedCommands(): string[];
	spendCredits(cost: number): boolean;
	canUseFreeCommands(): boolean;
	getCredits(): number;
	getLocalNickname(): string;
	getPeerNicknames(): string[];
	broadcastRemoteCommand(target: string, rawCommand: string): void;
	showToast(msg: string, ms?: number): void;
}

export interface CommandResult {
	ok: boolean;
	output?: string;
	error?: string;
	clearTerminal?: boolean;
}

export interface CommandContext {
	args: string[];
	rawArg: string;
	isRemote: boolean;
	fromName: string;
	role: UserRole;
	scene: SceneRuntime | null;
	host: CommandHost;
	bus: CommandBus;
	chargeCredits(cost: number): boolean;
}

export interface CommandDefinition {
	name: string;
	aliases?: string[];
	usage: string;
	description: string;
	minRole: UserRole;
	creditCost?: number;
	remoteAllowed: boolean;
	hidden?: boolean;
	completions?: (ctx: { args: string[]; scene: SceneRuntime | null; host: CommandHost }) => string[];
	handler: (ctx: CommandContext) => Promise<CommandResult | void> | CommandResult | void;
}

export interface CompletionResult {
	prefix: string;
	matches: string[];
	replacement: string | null;
}

function longestCommonPrefix(values: string[]): string {
	if (values.length === 0) return '';
	let prefix = values[0];
	for (let i = 1; i < values.length; i++) {
		const cur = values[i];
		let j = 0;
		while (j < prefix.length && j < cur.length && prefix[j].toLowerCase() === cur[j].toLowerCase()) {
			j++;
		}
		prefix = prefix.slice(0, j);
		if (!prefix) break;
	}
	return prefix;
}

/**
 * Declarative, scene-agnostic CommandBus supporting:
 * - Core + dynamic active-scene command registration
 * - 3-tier role gating (user / vip / admin) + granular per-command allow/revoke
 * - Remote @all / @nickname admin targeting with strict remoteAllowed allowlist
 * - Semicolon (;) command chaining & Tab autocompletion
 */
export class CommandBus {
	private host: CommandHost;
	private activeScene: SceneRuntime | null = null;
	private coreCommands = new Map<string, CommandDefinition>();
	private coreAliases = new Map<string, string>();
	private sceneCommands = new Map<string, CommandDefinition>();
	private sceneAliases = new Map<string, string>();
	private changeListeners = new Set<() => void>();

	constructor(host: CommandHost) {
		this.host = host;
	}

	subscribe(cb: () => void): () => void {
		this.changeListeners.add(cb);
		return () => this.changeListeners.delete(cb);
	}

	private notifyChange() {
		for (const cb of this.changeListeners) cb();
	}

	registerCommand(def: CommandDefinition): void {
		const key = def.name.toLowerCase();
		this.coreCommands.set(key, { ...def, name: key });
		if (def.aliases) {
			for (const alias of def.aliases) {
				this.coreAliases.set(alias.toLowerCase(), key);
			}
		}
		this.notifyChange();
	}

	unregisterCommand(name: string): void {
		const key = name.toLowerCase();
		this.coreCommands.delete(key);
		for (const [alias, target] of this.coreAliases.entries()) {
			if (target === key) this.coreAliases.delete(alias);
		}
		this.notifyChange();
	}

	registerActiveScene(scene: SceneRuntime): void {
		this.activeScene = scene;
		this.sceneCommands.clear();
		this.sceneAliases.clear();
		const cmds = scene.getSceneCommands?.() ?? [];
		for (const def of cmds) {
			const key = def.name.toLowerCase();
			this.sceneCommands.set(key, { ...def, name: key });
			if (def.aliases) {
				for (const alias of def.aliases) {
					this.sceneAliases.set(alias.toLowerCase(), key);
				}
			}
		}
		this.notifyChange();
	}

	unregisterActiveScene(sceneId: string): void {
		if (!this.activeScene || this.activeScene.sceneId !== sceneId) return;
		this.activeScene = null;
		this.sceneCommands.clear();
		this.sceneAliases.clear();
		this.notifyChange();
	}

	getActiveScene(): SceneRuntime | null {
		return this.activeScene;
	}

	resolveCommand(token: string): CommandDefinition | null {
		const low = token.trim().toLowerCase();
		if (!low) return null;
		const sceneTarget = this.sceneCommands.get(low) ?? this.sceneCommands.get(this.sceneAliases.get(low) ?? '');
		if (sceneTarget) return sceneTarget;
		return this.coreCommands.get(low) ?? this.coreCommands.get(this.coreAliases.get(low) ?? '') ?? null;
	}

	canExecute(def: CommandDefinition, role: UserRole, isRemote = false): boolean {
		if (isRemote) {
			return def.remoteAllowed;
		}
		return ROLE_RANK[role] >= ROLE_RANK[def.minRole] || this.host.hasGrantedCommand(def.name);
	}

	getAllCommandNames(onlyRemoteAllowed = false): string[] {
		const names = new Set<string>();
		for (const def of this.sceneCommands.values()) {
			if (!def.hidden && (!onlyRemoteAllowed || def.remoteAllowed)) names.add(def.name);
		}
		for (const def of this.coreCommands.values()) {
			if (!def.hidden && (!onlyRemoteAllowed || def.remoteAllowed)) names.add(def.name);
		}
		return Array.from(names).sort();
	}

	getVisibleCommands(roleOverride?: UserRole): {
		core: CommandDefinition[];
		scene: CommandDefinition[];
		admin: CommandDefinition[];
		granted: string[];
	} {
		const role = roleOverride ?? this.host.getRole();
		const core: CommandDefinition[] = [];
		const admin: CommandDefinition[] = [];
		const scene: CommandDefinition[] = [];

		for (const def of this.coreCommands.values()) {
			if (def.hidden) continue;
			if (!this.canExecute(def, role, false)) continue;
			if (def.minRole === 'admin') {
				admin.push(def);
			} else {
				core.push(def);
			}
		}

		for (const def of this.sceneCommands.values()) {
			if (def.hidden) continue;
			if (!this.canExecute(def, role, false)) continue;
			scene.push(def);
		}

		return {
			core,
			scene,
			admin,
			granted: this.host.getGrantedCommands()
		};
	}

	async execute(
		rawInput: string,
		opts?: { isRemote?: boolean; fromName?: string; callerRole?: UserRole }
	): Promise<CommandResult> {
		const trimmed = rawInput.trim();
		if (!trimmed) return { ok: true };

		const segments = trimmed
			.split(';')
			.map((s) => s.trim())
			.filter(Boolean)
			.slice(0, MAX_CHAIN_LENGTH);

		if (segments.length === 0) return { ok: true };

		const outs: string[] = [];
		const errs: string[] = [];
		let clearTerminal = false;

		for (const seg of segments) {
			const res = await this.executeSingleSegment(seg, opts);
			if (res.clearTerminal) clearTerminal = true;
			if (res.output) outs.push(res.output);
			if (!res.ok && res.error) errs.push(res.error);
		}

		return {
			ok: errs.length === 0,
			output: outs.length ? outs.join('\n') : undefined,
			error: errs.length ? errs.join('\n') : undefined,
			clearTerminal
		};
	}

	async executeRemote(fromName: string, rawCommand: string): Promise<CommandResult> {
		const res = await this.execute(rawCommand, {
			isRemote: true,
			fromName,
			callerRole: 'admin'
		});
		if (res.ok) {
			this.host.showToast(`[ADMIN ${fromName}] ${rawCommand}`, 2600);
		}
		return res;
	}

	private async executeSingleSegment(
		segment: string,
		opts?: { isRemote?: boolean; fromName?: string; callerRole?: UserRole }
	): Promise<CommandResult> {
		const isRemote = Boolean(opts?.isRemote);
		const effectiveRole = opts?.callerRole ?? this.host.getRole();
		const fromName = opts?.fromName ?? this.host.getLocalNickname();

		const tokens = segment.split(/\s+/);
		const first = tokens[0] ?? '';

		// Universal Admin remote shortcut: @all <cmd> or @<nickname> <cmd>
		if (!isRemote && first.startsWith('@') && first.length > 1) {
			if (effectiveRole !== 'admin') {
				return { ok: false, error: 'Permission denied: @target requires ADMIN role.' };
			}
			const target = first.slice(1).trim();
			const innerRaw = segment.slice(first.length).trim();
			if (!innerRaw) {
				return { ok: false, error: `Usage: @${target} <command> [args]` };
			}
			const innerTokens = innerRaw.split(/\s+/);
			const innerDef = this.resolveCommand(innerTokens[0] ?? '');
			if (!innerDef) {
				return { ok: false, error: `Unknown command '${innerTokens[0]}'.` };
			}
			if (!innerDef.remoteAllowed) {
				return { ok: false, error: `Command '${innerDef.name}' cannot be executed remotely.` };
			}

			this.host.broadcastRemoteCommand(target, innerRaw);

			const targetLow = target.toLowerCase();
			const selfLow = this.host.getLocalNickname().trim().toLowerCase();
			if (targetLow === 'all' || targetLow === selfLow) {
				const localRes = await this.executeSingleSegment(innerRaw, {
					isRemote: true,
					callerRole: 'admin',
					fromName: this.host.getLocalNickname()
				});
				if (!localRes.ok) {
					return localRes;
				}
				const extra = localRes.output ? `\n${localRes.output}` : '';
				return { ok: true, output: `[@${target}] -> ${innerRaw}${extra}` };
			}
			return { ok: true, output: `[@${target}] -> ${innerRaw}` };
		}

		const def = this.resolveCommand(first);
		if (!def) {
			return { ok: false, error: `Unknown command '${first}'. Type 'help'.` };
		}

		if (isRemote && !def.remoteAllowed) {
			return { ok: false, error: `Remote execution blocked for '${def.name}'.` };
		}

		if (!this.canExecute(def, effectiveRole, isRemote)) {
			if (def.hidden) {
				return { ok: false, error: `Unknown command '${first}'. Type 'help'.` };
			}
			return {
				ok: false,
				error: `Permission denied: '${def.name}' requires ${def.minRole.toUpperCase()} role or Admin 'allow ${def.name}'.`
			};
		}

		const args = tokens.slice(1);
		const rawArg = segment.slice(first.length).trim();

		const ctx: CommandContext = {
			args,
			rawArg,
			isRemote,
			fromName,
			role: effectiveRole,
			scene: this.activeScene,
			host: this.host,
			bus: this,
			chargeCredits: (cost: number) => {
				if (isRemote || this.host.canUseFreeCommands() || cost <= 0) return true;
				return this.host.spendCredits(cost);
			}
		};

		const result = await def.handler(ctx);
		if (!result) return { ok: true };
		return result;
	}

	getCompletions(rawInput: string): CompletionResult {
		const lastSemi = rawInput.lastIndexOf(';');
		const headPrefix = lastSemi >= 0 ? `${rawInput.slice(0, lastSemi + 1)} ` : '';
		const segment = lastSemi >= 0 ? rawInput.slice(lastSemi + 1).replace(/^\s+/, '') : rawInput.replace(/^\s+/, '');

		if (segment.startsWith('@')) {
			if (!this.host.isAdmin()) {
				return { prefix: segment, matches: [], replacement: null };
			}
			const spaceIdx = segment.indexOf(' ');
			if (spaceIdx < 0) {
				const peerTags = this.host.getPeerNicknames().map((n) => `@${n}`);
				const candidates = Array.from(new Set(['@all', ...peerTags]));
				const matches = candidates.filter((c) => c.toLowerCase().startsWith(segment.toLowerCase()));
				if (matches.length === 0) return { prefix: segment, matches: [], replacement: null };
				const lcp = longestCommonPrefix(matches);
				const suffix = matches.length === 1 ? ' ' : '';
				return {
					prefix: segment,
					matches,
					replacement: `${headPrefix}${lcp}${suffix}`
				};
			}

			const targetToken = segment.slice(0, spaceIdx);
			const afterTarget = segment.slice(spaceIdx + 1).replace(/^\s+/, '');
			const inner = this.completeCommandSegment(afterTarget, true);
			return {
				prefix: inner.prefix,
				matches: inner.matches,
				replacement: inner.replacement !== null ? `${headPrefix}${targetToken} ${inner.replacement}` : null
			};
		}

		const inner = this.completeCommandSegment(segment, false);
		return {
			prefix: inner.prefix,
			matches: inner.matches,
			replacement: inner.replacement !== null ? `${headPrefix}${inner.replacement}` : null
		};
	}

	private completeCommandSegment(segment: string, onlyRemoteAllowed: boolean): CompletionResult {
		const endsWithSpace = /\s$/.test(segment);
		const trimmed = segment.trim();
		const tokens = trimmed ? trimmed.split(/\s+/) : [];
		const role = this.host.getRole();

		// Completing the command name itself
		if (tokens.length === 0 || (tokens.length === 1 && !endsWithSpace)) {
			const prefix = tokens[0] ?? '';
			const cmdSet = new Set<string>();
			for (const def of this.sceneCommands.values()) {
				if (def.hidden) continue;
				if (onlyRemoteAllowed && !def.remoteAllowed) continue;
				if (this.canExecute(def, role, false)) cmdSet.add(def.name);
			}
			for (const def of this.coreCommands.values()) {
				if (def.hidden) continue;
				if (onlyRemoteAllowed && !def.remoteAllowed) continue;
				if (this.canExecute(def, role, false)) cmdSet.add(def.name);
			}
			const matches = Array.from(cmdSet)
				.filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()))
				.sort();
			if (matches.length === 0) return { prefix, matches: [], replacement: null };
			const lcp = longestCommonPrefix(matches);
			const suffix = matches.length === 1 ? ' ' : '';
			return { prefix, matches, replacement: `${lcp}${suffix}` };
		}

		// Completing command arguments
		const def = this.resolveCommand(tokens[0]);
		if (!def || !this.canExecute(def, role, false) || !def.completions) {
			return { prefix: '', matches: [], replacement: null };
		}
		const completedArgs = endsWithSpace ? tokens.slice(1) : tokens.slice(1, -1);
		const currentArg = endsWithSpace ? '' : tokens[tokens.length - 1];
		const candidates = def.completions({ args: completedArgs, scene: this.activeScene, host: this.host });
		const matches = candidates.filter((c) => c.toLowerCase().startsWith(currentArg.toLowerCase()));
		if (matches.length === 0) return { prefix: currentArg, matches: [], replacement: null };

		const base = `${[tokens[0], ...completedArgs].join(' ')} `;
		const lcp = longestCommonPrefix(matches);
		const suffix = matches.length === 1 ? ' ' : '';
		return {
			prefix: currentArg,
			matches,
			replacement: `${base}${lcp}${suffix}`
		};
	}
}
