import { CompanyBrainFilterAccessible, type AccessRequest, type MemoryRecord } from '../context/context-isolation.js';
/** Retrieval permission gate: applied before ranking so isolated records
 * (Atomé customer, LEX confidential, personal) can never surface. */
export const CompanyBrainPermissionFilter = (rs: MemoryRecord[], req: AccessRequest): MemoryRecord[] => CompanyBrainFilterAccessible(rs, req);
