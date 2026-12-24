import { filterAccessible, type AccessRequest, type MemoryRecord } from '../context/context-isolation.js';
/** Retrieval permission gate: applied before ranking so isolated records
 * (Atomé customer, LEX confidential, personal) can never surface. */
export const permissionFilter = (rs: MemoryRecord[], req: AccessRequest): MemoryRecord[] => filterAccessible(rs, req);
