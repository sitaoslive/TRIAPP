import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PolicyBlockedError, ValidationError } from "../../errors/app-error.js";

/**
 * P0-07 — Durable creative project/asset store abstraction.
 *
 * The pipeline previously defaulted to an in-memory Map, so projects,
 * assets and QA evidence vanished on restart while looking "ready".
 * Now:
 *  - `FileCreativeProjectStore` is the durable default implementation
 *    (JSON document, atomic tmp+rename writes, corrupt file fails loud
 *    instead of silently resetting). Point it at a persistent volume, or
 *    inject a Supabase-backed implementation of the same interface.
 *  - `InMemoryCreativeProjectStore` is an EXPLICIT test double only.
 *  - With no store configured the pipeline fails closed
 *    (`UnconfiguredCreativeProjectStore`); it never silently falls back
 *    to memory in production.
 */

export type CreativeStoreKind = "durable_file" | "in_memory_test_double" | "unconfigured" | "custom";

export interface CreativeProjectStore<TProject extends { id: string }> {
  readonly kind: CreativeStoreKind;
  get(projectId: string): TProject | undefined;
  getByIdempotencyKey(key: string): TProject | undefined;
  save(project: TProject, idempotencyKey?: string): void;
  list(): TProject[];
}

interface StoreDocument<TProject> {
  version: 1;
  projects: Record<string, TProject>;
  idempotencyKeys: Record<string, string>;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class FileCreativeProjectStore<TProject extends { id: string }>
  implements CreativeProjectStore<TProject>
{
  public readonly kind = "durable_file" as const;
  private readonly filePath: string;
  private document: StoreDocument<TProject> | undefined;

  public constructor(filePath: string) {
    if (!filePath.trim()) throw new ValidationError("creative store filePath is required");
    this.filePath = filePath;
  }

  private load(): StoreDocument<TProject> {
    if (this.document) return this.document;
    if (!existsSync(this.filePath)) {
      this.document = { version: 1, projects: {}, idempotencyKeys: {} };
      return this.document;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch (err) {
      throw new ValidationError(
        `creative project store at ${this.filePath} is corrupt; refusing to silently reset durable state`,
        { cause: err instanceof Error ? err.message : String(err) },
      );
    }
    const doc = parsed as Partial<StoreDocument<TProject>>;
    if (doc.version !== 1 || typeof doc.projects !== "object" || doc.projects === null) {
      throw new ValidationError(`creative project store at ${this.filePath} has an unsupported format`);
    }
    this.document = {
      version: 1,
      projects: doc.projects,
      idempotencyKeys: doc.idempotencyKeys ?? {},
    };
    return this.document;
  }

  private persist(): void {
    const doc = this.load();
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp-${process.pid}`;
    writeFileSync(tmpPath, JSON.stringify(doc, null, 2), "utf8");
    renameSync(tmpPath, this.filePath); // atomic replace on same filesystem
  }

  public get(projectId: string): TProject | undefined {
    const project = this.load().projects[projectId];
    return project ? clone(project) : undefined;
  }

  public getByIdempotencyKey(key: string): TProject | undefined {
    const doc = this.load();
    const id = doc.idempotencyKeys[key];
    return id ? this.get(id) : undefined;
  }

  public save(project: TProject, idempotencyKey?: string): void {
    const doc = this.load();
    doc.projects[project.id] = clone(project);
    if (idempotencyKey) doc.idempotencyKeys[idempotencyKey] = project.id;
    this.persist();
  }

  public list(): TProject[] {
    return Object.values(this.load().projects).map((p) => clone(p));
  }
}

/** Explicit test double. Never a production default. */
export class InMemoryCreativeProjectStore<TProject extends { id: string }>
  implements CreativeProjectStore<TProject>
{
  public readonly kind = "in_memory_test_double" as const;
  private readonly projects = new Map<string, TProject>();
  private readonly idempotencyKeys = new Map<string, string>();

  public get(projectId: string): TProject | undefined {
    const project = this.projects.get(projectId);
    return project ? clone(project) : undefined;
  }

  public getByIdempotencyKey(key: string): TProject | undefined {
    const id = this.idempotencyKeys.get(key);
    return id ? this.get(id) : undefined;
  }

  public save(project: TProject, idempotencyKey?: string): void {
    this.projects.set(project.id, clone(project));
    if (idempotencyKey) this.idempotencyKeys.set(idempotencyKey, project.id);
  }

  public list(): TProject[] {
    return [...this.projects.values()].map((p) => clone(p));
  }
}

/** Legacy injected Map, wrapped and labelled as the test double it is. */
export function mapAsTestDoubleStore<TProject extends { id: string }>(
  map: Map<string, TProject>,
): CreativeProjectStore<TProject> {
  const idempotencyKeys = new Map<string, string>();
  return {
    kind: "in_memory_test_double",
    get: (projectId) => {
      const project = map.get(projectId);
      return project ? clone(project) : undefined;
    },
    getByIdempotencyKey: (key) => {
      const id = idempotencyKeys.get(key);
      const project = id ? map.get(id) : undefined;
      return project ? clone(project) : undefined;
    },
    save: (project, idempotencyKey) => {
      map.set(project.id, clone(project));
      if (idempotencyKey) idempotencyKeys.set(idempotencyKey, project.id);
    },
    list: () => [...map.values()].map((p) => clone(p)),
  };
}

/** Production default when nothing is configured: fail closed, loudly. */
export class UnconfiguredCreativeProjectStore<TProject extends { id: string }>
  implements CreativeProjectStore<TProject>
{
  public readonly kind = "unconfigured" as const;

  private blocked(): never {
    throw new PolicyBlockedError(
      "Creative studio durable store is not configured; inject a CreativeProjectStore " +
        "(e.g. FileCreativeProjectStore on a persistent volume or a Supabase-backed store) " +
        "or set CREATIVE_STUDIO_STORE_PATH. Refusing to silently use in-memory state.",
      "TRANSPORT_UNCONFIGURED",
      503,
    );
  }

  public get(): TProject | undefined { return this.blocked(); }
  public getByIdempotencyKey(): TProject | undefined { return this.blocked(); }
  public save(): void { this.blocked(); }
  public list(): TProject[] { return this.blocked(); }
}
