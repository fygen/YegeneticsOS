import { buildSectorGreedyMesh, type SectorMeshOutput, type SectorNeighbors } from './VoxelGreedyMesher';
import { generateVoxelSector } from './VoxelTerrainGen';
import type { VoxelDeltaTuple } from './VoxelTypes';

export interface WorkerSectorRequest {
	reqId: number;
	cx: number;
	cz: number;
	seed: number;
	deltas: VoxelDeltaTuple[];
}

export interface WorkerSectorResponse {
	reqId: number;
	cx: number;
	cz: number;
	voxels: Uint32Array;
	mesh: SectorMeshOutput;
}

function collectTransferables(voxels: Uint32Array, mesh: SectorMeshOutput): Transferable[] {
	return [
		voxels.buffer,
		mesh.opaque.positions.buffer,
		mesh.opaque.normals.buffer,
		mesh.opaque.colors.buffer,
		mesh.opaque.meta.buffer,
		mesh.opaque.indices.buffer,
		mesh.translucent.positions.buffer,
		mesh.translucent.normals.buffer,
		mesh.translucent.colors.buffer,
		mesh.translucent.meta.buffer,
		mesh.translucent.indices.buffer
	];
}

self.onmessage = (e: MessageEvent<WorkerSectorRequest>) => {
	const { reqId, cx, cz, seed, deltas } = e.data;
	const voxels = generateVoxelSector(cx, cz, seed, deltas);
	const neighbors: SectorNeighbors | undefined = undefined;
	const mesh = buildSectorGreedyMesh(voxels, cx, cz, neighbors);
	const payload: WorkerSectorResponse = { reqId, cx, cz, voxels, mesh };
	(self as unknown as { postMessage: (msg: unknown, transfer: Transferable[]) => void }).postMessage(
		payload,
		collectTransferables(voxels, mesh)
	);
};
