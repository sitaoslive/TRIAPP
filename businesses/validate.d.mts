export const EXPECTED_IDS: string[];
export function loadBusinesses(dir: string): Array<{
  dirId: string;
  raw: string;
  cfg: Record<string, unknown> & {
    status: string;
    sales: { enabled: boolean };
    isolation: { keyword: string | null };
  };
}>;
export function validateBusinesses(dir: string): { errors: string[]; count: number };
