export const SECTOR_SX = 16;
export const SECTOR_SY = 48;
export const SECTOR_SZ = 16;
export const SECTOR_MIN_Y = -16;
export const SECTOR_MAX_Y = SECTOR_MIN_Y + SECTOR_SY - 1; // +31
export const SECTOR_VOLUME = SECTOR_SX * SECTOR_SY * SECTOR_SZ; // 12288 Uint32 entries (48 KB/sector)

export const VoxelBlockId = {
	AIR: 0,
	ANTHRACITE: 1,
	PCB_TRACE: 2,
	DARK_GLASS: 3,
	ARCHIVE_MONOLITH: 4,
	CORRUPT_VOXEL: 5,
	DATA_FLUID: 6,
	FIREWALL_SHELL: 7,
	ENERGY_COLUMN: 8,
	CLOCK_GEN: 9,
	GATE_AND: 10,
	GATE_OR: 11,
	GATE_NOT: 12,
	FIREWALL_DOOR: 13,
	SHIELD_PYLON: 14,
	CORRUPT_CORE: 15
} as const;

export type VoxelBlockIdValue = (typeof VoxelBlockId)[keyof typeof VoxelBlockId];

export const VoxelSubnet = {
	SYSTEM: 0,
	ARCHIVE: 1,
	QUARANTINE: 2,
	USER: 3
} as const;

export const VOXEL_FLAG_UNBREAKABLE = 1;
export const VOXEL_FLAG_TRANSPARENT = 2;
export const VOXEL_FLAG_FLUID = 4;

export type VoxelDeltaTuple = [number, number, number, number];

export interface VoxelPaletteEntry {
	id: VoxelBlockIdValue;
	nameKey: string;
	shortLabel: string;
	color: string;
	defaultSignal: number;
	defaultSubnet: number;
	flags: number;
}

export const VOXEL_PALETTE_BLOCKS: VoxelPaletteEntry[] = [
	{
		id: VoxelBlockId.ANTHRACITE,
		nameKey: 'voxel.blocks.anthracite',
		shortLabel: 'BASE',
		color: '#2d3b4e',
		defaultSignal: 0,
		defaultSubnet: VoxelSubnet.SYSTEM,
		flags: 0
	},
	{
		id: VoxelBlockId.PCB_TRACE,
		nameKey: 'voxel.blocks.pcbTrace',
		shortLabel: 'PCB',
		color: '#00f0ff',
		defaultSignal: 12,
		defaultSubnet: VoxelSubnet.USER,
		flags: 0
	},
	{
		id: VoxelBlockId.DARK_GLASS,
		nameKey: 'voxel.blocks.darkGlass',
		shortLabel: 'GLASS',
		color: '#00a8cc',
		defaultSignal: 2,
		defaultSubnet: VoxelSubnet.SYSTEM,
		flags: VOXEL_FLAG_TRANSPARENT
	},
	{
		id: VoxelBlockId.FIREWALL_SHELL,
		nameKey: 'voxel.blocks.firewallShell',
		shortLabel: 'FWALL',
		color: '#00d8ff',
		defaultSignal: 6,
		defaultSubnet: VoxelSubnet.SYSTEM,
		flags: 0
	},
	{
		id: VoxelBlockId.ENERGY_COLUMN,
		nameKey: 'voxel.blocks.energyColumn',
		shortLabel: 'ENERGY',
		color: '#00ff9d',
		defaultSignal: 15,
		defaultSubnet: VoxelSubnet.USER,
		flags: 0
	},
	{
		id: VoxelBlockId.ARCHIVE_MONOLITH,
		nameKey: 'voxel.blocks.archiveMonolith',
		shortLabel: 'MONO',
		color: '#ffaa00',
		defaultSignal: 4,
		defaultSubnet: VoxelSubnet.ARCHIVE,
		flags: 0
	},
	{
		id: VoxelBlockId.CORRUPT_VOXEL,
		nameKey: 'voxel.blocks.corruptVoxel',
		shortLabel: 'CORR',
		color: '#ff3366',
		defaultSignal: 9,
		defaultSubnet: VoxelSubnet.QUARANTINE,
		flags: 0
	}
];

export function packVoxel(
	blockId: number,
	signal = 0,
	integrity = 15,
	topoMask = 0,
	subnet = 0,
	flags = 0
): number {
	return (
		((blockId & 0xff) |
			((signal & 0x0f) << 8) |
			((integrity & 0x0f) << 12) |
			((topoMask & 0x0f) << 16) |
			((subnet & 0x0f) << 20) |
			((flags & 0xff) << 24)) >>>
		0
	);
}

export function unpackBlockId(v: number): number {
	return v & 0xff;
}

export function unpackSignal(v: number): number {
	return (v >>> 8) & 0x0f;
}

export function unpackIntegrity(v: number): number {
	return (v >>> 12) & 0x0f;
}

export function unpackTopo(v: number): number {
	return (v >>> 16) & 0x0f;
}

export function unpackSubnet(v: number): number {
	return (v >>> 20) & 0x0f;
}

export function unpackFlags(v: number): number {
	return (v >>> 24) & 0xff;
}

export function isVoxelSolid(v: number): boolean {
	const id = v & 0xff;
	return id !== VoxelBlockId.AIR && id !== VoxelBlockId.DATA_FLUID;
}

export function isVoxelTranslucent(v: number): boolean {
	const id = v & 0xff;
	return id === VoxelBlockId.DARK_GLASS || id === VoxelBlockId.DATA_FLUID;
}

export function isVoxelOpaque(v: number): boolean {
	const id = v & 0xff;
	return id !== VoxelBlockId.AIR && !isVoxelTranslucent(v);
}

export function voxelIndex(lx: number, ly: number, lz: number): number {
	return (ly * SECTOR_SZ + lz) * SECTOR_SX + lx;
}

export function worldToSector(wx: number, wz: number): { cx: number; cz: number } {
	return {
		cx: Math.floor(wx / SECTOR_SX),
		cz: Math.floor(wz / SECTOR_SZ)
	};
}

export function localCoordFromWorld(wx: number, wy: number, wz: number): {
	cx: number;
	cz: number;
	lx: number;
	ly: number;
	lz: number;
} {
	const cx = Math.floor(wx / SECTOR_SX);
	const cz = Math.floor(wz / SECTOR_SZ);
	const lx = wx - cx * SECTOR_SX;
	const ly = wy - SECTOR_MIN_Y;
	const lz = wz - cz * SECTOR_SZ;
	return { cx, cz, lx, ly, lz };
}
