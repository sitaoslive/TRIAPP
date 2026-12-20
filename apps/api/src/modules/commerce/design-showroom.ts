import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseClient } from "../../db/types.js";
import { NotFoundError, PolicyBlockedError, ValidationError } from "../../errors/app-error.js";
import type { EventOutboxService } from "../events/outbox-service.js";
import type { WorkspaceService } from "../workspaces/workspace-service.js";
import type { CommerceAndFinancialLedger } from "./commerce-ledger.js";
import type { UnifiedCommercialOsService } from "./unified-commercial-os.js";
import { stripImageMetadata } from "./image-metadata.js";
import { redactPii } from "../security/pii-filter.js";

export const SHOWROOM_STYLES = ["Orgánico moderno", "Minimalista"] as const;
export type ShowroomStyle = (typeof SHOWROOM_STYLES)[number];

export const SHOWROOM_ROOMS = [
  "Sala",
  "Comedor",
  "Dormitorio",
  "Kids",
  "Babies",
  "Estudio",
  "Garden",
  "Combos",
] as const;
export type ShowroomRoomCategory = (typeof SHOWROOM_ROOMS)[number];

export const SHOWROOM_CONCEPTS = ["Esencial", "Equilibrio", "Signature"] as const;
export type ShowroomConceptTier = (typeof SHOWROOM_CONCEPTS)[number];

export type ShowroomBrandPreset = "atome_design" | "only_home_demo" | "custom_workspace";
export type ShowroomCurrency = "USD" | "COP";

export interface ShowroomPalette {
  index: number;
  name: string;
  description: string;
  colors: readonly string[];
}

export const SHOWROOM_PALETTES: readonly ShowroomPalette[] = [
  { index: 0, name: "Neutros cálidos", description: "Acogedores, naturales y sofisticados.", colors: ["#F7F4EE", "#EAE2D5", "#D6C5B0", "#A68A6E", "#5C4736"] },
  { index: 1, name: "Neutros claros", description: "Luz, frescura y amplitud.", colors: ["#FAF8F5", "#EFECE6", "#DDD6CA", "#C9B99F", "#A99272"] },
  { index: 2, name: "Tonos tierra", description: "Madera, arcilla y calidez.", colors: ["#F4EFE6", "#D9C7B0", "#B97355", "#7B5B45", "#4D392C"] },
  { index: 3, name: "Verde natural", description: "La serenidad de la naturaleza.", colors: ["#F7F4EE", "#D8C8B4", "#6B7B5A", "#9E8266", "#584434"] },
  { index: 4, name: "Contrastes modernos", description: "Contrastes suaves y profundos.", colors: ["#F7F4EE", "#DDD5C8", "#A39D94", "#55524E", "#292725"] },
  { index: 5, name: "Monocromático", description: "Armonía en cada matiz.", colors: ["#FAF8F5", "#EFEBE4", "#DFD8CE", "#C8BEB1", "#8F8478"] },
];

export interface ShowroomCatalogItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  finish: string;
  price: number;
  currency: ShowroomCurrency;
  brandPreset: ShowroomBrandPreset;
}

const ATOME_DESIGN_CATALOG: readonly ShowroomCatalogItem[] = [
  { id: "atome-sofa-nuvola", sku: "ATM-SOF-01", name: "Sofá Modular Nuvola", category: "Sofá", finish: "Bouclé marfil · base roble", price: 2450, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-sofa-calma", sku: "ATM-SOF-02", name: "Sofá Orgánico Calma", category: "Sofá", finish: "Lino arena · curvas suaves", price: 1850, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-mesa-travertino", sku: "ATM-MES-01", name: "Mesa de Centro Travertino", category: "Mesa", finish: "Piedra natural mate · circular", price: 780, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-mesa-roble", sku: "ATM-MES-02", name: "Mesa Auxiliar Roble Escultural", category: "Mesa", finish: "Madera natural cepillada", price: 420, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-silla-atelier", sku: "ATM-SIL-01", name: "Poltrona Atelier", category: "Silla", finish: "Terciopelo oliva · nogal", price: 690, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-comedor-monolito", sku: "ATM-COM-01", name: "Mesa Comedor Monolito 8P", category: "Comedor Mesa", finish: "Roble ahumado · borde orgánico", price: 2200, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-comedor-silla", sku: "ATM-CMS-01", name: "Set 4 Sillas Comedor Brisa", category: "Comedor Silla", finish: "Lino claro · fresno", price: 1120, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-cama-santuario", sku: "ATM-CAM-01", name: "Cama King Santuario", category: "Cama", finish: "Tapizado taupe suave", price: 1950, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-escritorio-studio", sku: "ATM-ESC-01", name: "Escritorio Ejecutivo Atelier", category: "Escritorio", finish: "Nogal americano · cuero arena", price: 1280, currency: "USD", brandPreset: "atome_design" },
  { id: "atome-decor-lampara", sku: "ATM-DEC-01", name: "Lámpara Escultórica Alabastro", category: "Decoración", finish: "Alabastro cálido · latón cepillado", price: 360, currency: "USD", brandPreset: "atome_design" },
];

const ONLY_HOME_DEMO_CATALOG: readonly ShowroomCatalogItem[] = [
  { id: "oh-sofa-olive", sku: "OH-SOF-101", name: "Sofá Modular Olive", category: "Sofá", finish: "Tapizado marfil · textura natural", price: 3200000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-sofa-beta", sku: "OH-SOF-102", name: "Sofá Curvo Beta", category: "Sofá", finish: "Tela arena · estructura roble", price: 4600000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-mesa-sion", sku: "OH-MES-201", name: "Mesa de Centro Sion Circular", category: "Mesa", finish: "Madera natural · acabado mate", price: 950000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-silla-nevada", sku: "OH-SIL-301", name: "Poltrona Auxiliar Nevada", category: "Silla", finish: "Bouclé sand · patas nogal", price: 1250000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-comedor-terra", sku: "OH-COM-401", name: "Comedor Terra 6 Puestos", category: "Comedor Mesa", finish: "Roble natural · líneas orgánicas", price: 3800000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-comedor-silla", sku: "OH-CMS-402", name: "Silla Comedor Lino Arena (x4)", category: "Comedor Silla", finish: "Lino natural · madera clara", price: 1800000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-cama-aura", sku: "OH-CAM-501", name: "Cama Queen Aura", category: "Cama", finish: "Tapizado taupe · cabecera curva", price: 2950000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-escritorio-nord", sku: "OH-ESC-601", name: "Escritorio Minimal Nord", category: "Escritorio", finish: "Madera clara · acero arena", price: 1450000, currency: "COP", brandPreset: "only_home_demo" },
  { id: "oh-decor-jarron", sku: "OH-DEC-701", name: "Set Decorativo Cerámica Terracota", category: "Decoración", finish: "Arcilla mate artesanal", price: 420000, currency: "COP", brandPreset: "only_home_demo" },
];

export interface ShowroomSelectedItem {
  id: string;
  roomId: string;
  quantity: number;
  selected: boolean;
}

export interface ShowroomLayoutZone {
  id?: string;
  label: string;
  category: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  placementNote: string;
}

export interface ShowroomRecommendation {
  source: "deterministic_catalog_engine";
  model: string;
  currency: ShowroomCurrency;
  summary: string;
  totalPrice: number;
  withinBudget: boolean;
  recommendedItems: Array<{ id: string; sku: string; name: string; price: number; reason: string }>;
  layoutTitle: string;
  layoutFlowTip: string;
  layoutZones: ShowroomLayoutZone[];
}

function categoriesForRoom(roomCategory: ShowroomRoomCategory, concept: ShowroomConceptTier): string[] {
  const count = concept === "Esencial" ? 1 : concept === "Equilibrio" ? 2 : 3;
  switch (roomCategory) {
    case "Sala":
    case "Combos":
      return ["Sofá", "Mesa", "Silla"].slice(0, count);
    case "Comedor":
      return ["Comedor Mesa", "Comedor Silla", "Decoración"].slice(0, count);
    case "Dormitorio":
      return ["Cama", "Decoración"].slice(0, count);
    case "Estudio":
      return ["Escritorio", "Decoración"].slice(0, count);
    case "Kids":
    case "Babies":
      return ["Cama", "Decoración"].slice(0, count);
    case "Garden":
      return ["Silla", "Mesa"].slice(0, count);
  }
}

function scoreCatalogItem(
  item: ShowroomCatalogItem,
  queryTokens: string,
  budget: number,
): number {
  const hay = `${item.name} ${item.finish} ${item.category}`.toLowerCase();
  let score = 0;
  for (const token of [
    "marfil",
    "sand",
    "taupe",
    "arena",
    "terracota",
    "modular",
    "circular",
    "roble",
    "oliva",
    "olive",
    "travertino",
    "bouclé",
  ]) {
    if (queryTokens.includes(token) && hay.includes(token)) score += 4;
  }
  if (queryTokens.includes("minimal") && (hay.includes("marfil") || hay.includes("arena") || hay.includes("clara"))) {
    score += 3;
  }
  if ((queryTokens.includes("orgán") || queryTokens.includes("cálid")) && (hay.includes("curv") || hay.includes("circular") || hay.includes("oliva") || hay.includes("roble"))) {
    score += 3;
  }
  if (item.price <= budget) score += 1;
  return score;
}

/**
 * White-Label AI Design Showroom Engine (integrated from sitaoslive/prompt-design-studio).
 * Strictly workspace-isolated, zero hallucinated SKUs, deterministic budget enforcement,
 * SHA-256 immutable QR share links, and direct conversion to Customer 360 + Commerce Ledger.
 */
export interface ShowroomVisionProvider {
  readonly providerId: string;
  analyzeRoomPhoto(input: {
    photoDataUrl: string; currentRoom: ShowroomRoomCategory; notes?: string;
  }): Promise<{
    detectedRoom: ShowroomRoomCategory; detectedStyle: ShowroomStyle;
    suggestedPaletteIndex: number; lighting: string; materials: string[]; reason: string;
  }>;
}

export interface ShowroomRoomAnalysis {
  detectedRoom: ShowroomRoomCategory;
  detectedStyle: ShowroomStyle;
  suggestedPaletteIndex: number;
  lighting: string;
  materials: string[];
  reason: string;
  confidence: "media" | "referencia";
  /** C-014 provenance: never claim vision that did not happen. */
  source: "notes_only" | "authorized_vision_provider";
  visionProviderId: string | null;
  /** C-014 kiosk privacy: the photo is never persisted by this service. */
  photoStored: false;
  retention: "none_ephemeral_provider_only" | "none_not_sent";
  metadataStripped: boolean;
  notesRedactedCategories: string[];
}

export class DesignShowroomService {
  private readonly db: DatabaseClient;
  private readonly workspaces: WorkspaceService;
  private readonly outbox: EventOutboxService;
  private readonly unifiedCommercial: UnifiedCommercialOsService;
  private readonly commerce: CommerceAndFinancialLedger;
  private readonly visionProvider: ShowroomVisionProvider | undefined;

  public constructor(deps: {
    db: DatabaseClient;
    workspaces: WorkspaceService;
    outbox: EventOutboxService;
    unifiedCommercial: UnifiedCommercialOsService;
    commerce: CommerceAndFinancialLedger;
    visionProvider?: ShowroomVisionProvider;
  }) {
    this.db = deps.db;
    this.workspaces = deps.workspaces;
    this.outbox = deps.outbox;
    this.unifiedCommercial = deps.unifiedCommercial;
    this.commerce = deps.commerce;
    this.visionProvider = deps.visionProvider;
  }

  public getCatalogForPreset(brandPreset: ShowroomBrandPreset): readonly ShowroomCatalogItem[] {
    if (brandPreset === "only_home_demo") {
      return ONLY_HOME_DEMO_CATALOG;
    }
    return ATOME_DESIGN_CATALOG;
  }

  public getPalettes(): readonly ShowroomPalette[] {
    return SHOWROOM_PALETTES;
  }

  public computeSelectionTotal(
    items: readonly ShowroomSelectedItem[],
    brandPreset: ShowroomBrandPreset,
  ): number {
    const catalog = this.getCatalogForPreset(brandPreset);
    const byId = new Map(catalog.map((c) => [c.id, c]));
    let total = 0;
    for (const item of items) {
      if (!item.selected) continue;
      const product = byId.get(item.id);
      if (!product) {
        throw new ValidationError(`Unknown catalog item "${item.id}" for preset "${brandPreset}" (zero hallucinated SKUs)`);
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
        throw new ValidationError(`Invalid quantity ${item.quantity} for item "${item.id}"`);
      }
      total += product.price * item.quantity;
    }
    return total;
  }

  /**
   * C-014 notes-only suggestion. A photo staged in the browser is NOT seen
   * here; hasPhoto is accepted for compatibility and never raises
   * confidence. Real photo analysis goes through analyzeRoomPhoto.
   */
  public analyzeRoom(params: {
    currentRoom: ShowroomRoomCategory;
    notes?: string;
    hasPhoto?: boolean;
  }): ShowroomRoomAnalysis {
    const notes = (params.notes ?? "").toLowerCase();
    const detectedRoom: ShowroomRoomCategory = notes.includes("comedor")
      ? "Comedor"
      : notes.includes("dormitorio") || notes.includes("alcoba") || notes.includes("cuarto")
        ? "Dormitorio"
        : notes.includes("estudio") || notes.includes("oficina")
          ? "Estudio"
          : notes.includes("terraza") || notes.includes("jardín")
            ? "Garden"
            : params.currentRoom;
    const detectedStyle: ShowroomStyle =
      notes.includes("minimal") || notes.includes("moderno puro") || notes.includes("monocrom")
        ? "Minimalista"
        : "Orgánico moderno";
    return {
      detectedRoom,
      detectedStyle,
      suggestedPaletteIndex: detectedStyle === "Minimalista" ? 1 : 0,
      lighting: "No evaluada: sin proveedor de visión autorizado no se afirma análisis de la foto",
      materials: [],
      reason:
        "Sugerencia basada solo en notas y selección actual (notes_only); la foto no fue enviada ni analizada.",
      confidence: "referencia",
      source: "notes_only",
      visionProviderId: null,
      photoStored: false,
      retention: "none_not_sent",
      metadataStripped: false,
      notesRedactedCategories: [],
    };
  }

  /**
   * C-014 authorized photo path: explicit consent + an injected vision
   * provider are both required. Unconfigured = fail-closed 503, never a
   * fabricated visual analysis. The photo is passed to the provider only;
   * it is not persisted by this service.
   */
  public async analyzeRoomPhoto(params: {
    currentRoom: ShowroomRoomCategory;
    notes?: string;
    photoDataUrl: string;
    consentGranted: boolean;
  }): Promise<ShowroomRoomAnalysis> {
    if (!params.consentGranted) {
      throw new PolicyBlockedError(
        "Photo analysis requires explicit customer consent to send the photo to the vision provider",
        "APPROVAL_REQUIRED", 403,
      );
    }
    const m = params.photoDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m || (m[2]?.length ?? 0) > 14 * 1024 * 1024) {
      throw new ValidationError("photoDataUrl must be a JPEG/PNG/WebP data URL up to ~10 MB");
    }
    if (!this.visionProvider) {
      throw new PolicyBlockedError(
        "Vision provider is not commissioned/authorized; photo was NOT sent and no visual analysis was performed (fail-closed)",
        "TRANSPORT_UNCONFIGURED", 503,
      );
    }
    // C-014: strip EXIF/XMP/text metadata and redact PII from notes
    // BEFORE anything leaves the server; verify magic bytes vs MIME.
    const stripped = stripImageMetadata(params.photoDataUrl);
    const redacted = params.notes !== undefined ? redactPii(params.notes) : null;
    const result = await this.visionProvider.analyzeRoomPhoto({
      photoDataUrl: stripped.photoDataUrl, currentRoom: params.currentRoom,
      ...(redacted ? { notes: redacted.text } : {}),
    });
    if (!(SHOWROOM_ROOMS as readonly string[]).includes(result.detectedRoom) ||
        !(SHOWROOM_STYLES as readonly string[]).includes(result.detectedStyle) ||
        !Number.isInteger(result.suggestedPaletteIndex) ||
        result.suggestedPaletteIndex < 0 || result.suggestedPaletteIndex > 5) {
      throw new ValidationError("Vision provider returned an invalid analysis contract");
    }
    return {
      ...result,
      materials: result.materials.slice(0, 8).map((v) => String(v).slice(0, 80)),
      lighting: String(result.lighting).slice(0, 200),
      reason: String(result.reason).slice(0, 500),
      confidence: "media",
      source: "authorized_vision_provider",
      visionProviderId: this.visionProvider.providerId,
      photoStored: false,
      retention: "none_ephemeral_provider_only",
      metadataStripped: stripped.metadataStripped,
      notesRedactedCategories: redacted?.categories ?? [],
    };
  }

  public recommendLayout(params: {
    brandPreset: ShowroomBrandPreset;
    roomCategory: ShowroomRoomCategory;
    style: ShowroomStyle;
    conceptTier: ShowroomConceptTier;
    budgetAmount: number;
    strictBudget: boolean;
    paletteIndex?: number;
    styleNotes?: string;
  }): ShowroomRecommendation {
    const catalog = this.getCatalogForPreset(params.brandPreset);
    const currency: ShowroomCurrency = params.brandPreset === "only_home_demo" ? "COP" : "USD";
    const categories = categoriesForRoom(params.roomCategory, params.conceptTier);
    const paletteName = SHOWROOM_PALETTES[params.paletteIndex ?? 0]?.name ?? "Neutros cálidos";
    const queryTokens = `${params.style} ${paletteName} ${params.styleNotes ?? ""}`.toLowerCase();

    const picked: Array<{ item: ShowroomCatalogItem; reason: string }> = [];
    let remaining = params.budgetAmount;

    for (const category of categories) {
      const candidates = catalog
        .filter((c) => c.category === category)
        .sort((a, b) => scoreCatalogItem(b, queryTokens, params.budgetAmount) - scoreCatalogItem(a, queryTokens, params.budgetAmount) || a.price - b.price);

      const chosen = params.strictBudget
        ? candidates.find((c) => c.price <= remaining)
        : candidates[0];

      if (chosen) {
        remaining -= chosen.price;
        picked.push({
          item: chosen,
          reason: `Equilibrio en ${category.toLowerCase()} con acabado ${chosen.finish} acorde a tu estilo ${params.style}.`,
        });
      }
    }

    const totalPrice = picked.reduce((acc, p) => acc + p.item.price, 0);
    const withinBudget = !params.strictBudget || totalPrice <= params.budgetAmount;

    const layoutZones: ShowroomLayoutZone[] = [];
    const primary = picked[0]?.item;
    const secondary = picked[1]?.item;
    const accent = picked[2]?.item;

    if (primary) {
      layoutZones.push({
        id: primary.id,
        label: primary.name,
        category: primary.category,
        x: 16,
        y: 14,
        w: 56,
        h: 24,
        rotation: 0,
        placementNote: `Ubica ${primary.name} como pieza protagonista frente a la entrada de luz natural.`,
      });
    }
    if (secondary) {
      layoutZones.push({
        id: secondary.id,
        label: secondary.name,
        category: secondary.category,
        x: 28,
        y: 44,
        w: 32,
        h: 18,
        rotation: 0,
        placementNote: `Mantén 40–45 cm de paso libre alrededor de ${secondary.name}.`,
      });
    }
    if (accent) {
      layoutZones.push({
        id: accent.id,
        label: accent.name,
        category: accent.category,
        x: 68,
        y: 46,
        w: 20,
        h: 22,
        rotation: 335,
        placementNote: `Orienta ${accent.name} hacia el centro para equilibrar la composición.`,
      });
    }
    layoutZones.push({
      label: "Corredor de circulación",
      category: "Circulación",
      x: 8,
      y: 74,
      w: 84,
      h: 14,
      rotation: 0,
      placementNote: "Deja al menos 80 cm despejados para transitar cómodamente.",
    });

    return {
      source: "deterministic_catalog_engine",
      model: `${params.brandPreset}-catalog-matcher-v1`,
      currency,
      summary: `Seleccionamos ${picked.length} pieza(s) verificadas para ${params.roomCategory} (${params.style} · ${params.conceptTier}) por ${totalPrice.toLocaleString("en-US")} ${currency}.`,
      totalPrice,
      withinBudget,
      recommendedItems: picked.map((p) => ({
        id: p.item.id,
        sku: p.item.sku,
        name: p.item.name,
        price: p.item.price,
        reason: p.reason,
      })),
      layoutTitle: `Distribución espacial 2D · ${params.roomCategory}`,
      layoutFlowTip:
        "Prioriza la entrada de luz natural sin bloquear ventanas y conserva 40–45 cm libres alrededor de mesas centrales.",
      layoutZones,
    };
  }

  public async saveSession(params: {
    workspaceId: string;
    actorUserId: string;
    sessionId?: string;
    brandPreset: ShowroomBrandPreset;
    mode?: "website" | "showroom";
    style: ShowroomStyle;
    paletteIndex: number;
    budgetAmount: number;
    strictBudget: boolean;
    conceptTier: ShowroomConceptTier;
    rooms: Array<{ id: string; category: ShowroomRoomCategory }>;
    items: ShowroomSelectedItem[];
    notes?: string;
    approved?: boolean;
    now?: Date;
  }): Promise<{
    id: string;
    workspaceId: string;
    revision: number;
    currency: ShowroomCurrency;
    totalPrice: number;
    withinBudget: boolean;
    expiresAt: string;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (params.rooms.length === 0 || params.rooms.length > 5) {
      throw new ValidationError("Showroom session requires between 1 and 5 rooms");
    }
    const roomIds = new Set(params.rooms.map((r) => r.id));
    if (roomIds.size !== params.rooms.length) {
      throw new ValidationError("Room IDs must be unique within a showroom session");
    }
    for (const item of params.items) {
      if (!roomIds.has(item.roomId)) {
        throw new ValidationError(`Item "${item.id}" references unknown roomId "${item.roomId}"`);
      }
    }

    const totalPrice = this.computeSelectionTotal(params.items, params.brandPreset);
    const withinBudget = !params.strictBudget || totalPrice <= params.budgetAmount;
    if (!withinBudget) {
      throw new PolicyBlockedError(
        `Strict budget exceeded: selection total ${totalPrice} > budget ${params.budgetAmount}`,
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const currency: ShowroomCurrency = params.brandPreset === "only_home_demo" ? "COP" : "USD";
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const stateJson = JSON.stringify({
      rooms: params.rooms,
      items: params.items,
      notes: (params.notes ?? "").trim(),
      totalPrice,
      currency,
    });

    if (params.sessionId) {
      const existingRes = await this.db.query<{ revision: number | string }>(
        `SELECT revision FROM design_showroom_sessions WHERE id = $1 AND workspace_id = $2`,
        [params.sessionId, params.workspaceId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new NotFoundError(`Showroom session not found: ${params.sessionId}`);
      }
      const nextRev = Number(existing.revision) + 1;
      await this.db.query(
        `UPDATE design_showroom_sessions
         SET style = $1, palette_index = $2, budget_amount = $3, strict_budget = $4,
             concept_tier = $5, state_json = $6, revision = $7, approved = $8,
             expires_at = $9, updated_at = $10
         WHERE id = $11 AND workspace_id = $12`,
        [
          params.style,
          params.paletteIndex,
          params.budgetAmount,
          params.strictBudget,
          params.conceptTier,
          stateJson,
          nextRev,
          params.approved ?? false,
          expiresAt,
          nowIso,
          params.sessionId,
          params.workspaceId,
        ],
      );
      return {
        id: params.sessionId,
        workspaceId: params.workspaceId,
        revision: nextRev,
        currency,
        totalPrice,
        withinBudget,
        expiresAt,
      };
    }

    const id = randomUUID();
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO design_showroom_sessions
          (id, workspace_id, created_by, brand_preset, mode, currency, style, palette_index,
           budget_amount, strict_budget, concept_tier, state_json, revision, approved,
           expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13, $14, $15, $16)`,
        [
          id,
          params.workspaceId,
          params.actorUserId,
          params.brandPreset,
          params.mode ?? "website",
          currency,
          params.style,
          params.paletteIndex,
          params.budgetAmount,
          params.strictBudget,
          params.conceptTier,
          stateJson,
          params.approved ?? false,
          expiresAt,
          nowIso,
          nowIso,
        ],
      );
      await this.outbox.enqueue(
        {
          eventId: `showroom.design_created:${id}`,
          workspaceId: params.workspaceId,
          eventType: "showroom.design_created",
          payload: { sessionId: id, brandPreset: params.brandPreset, totalPrice, currency },
          now,
        },
        tx,
      );
    });

    return {
      id,
      workspaceId: params.workspaceId,
      revision: 1,
      currency,
      totalPrice,
      withinBudget,
      expiresAt,
    };
  }

  public async createImmutableShareLink(params: {
    workspaceId: string;
    actorUserId: string;
    sessionId: string;
    ttlHours?: number;
    now?: Date;
  }): Promise<{
    shareId: string;
    shareToken: string;
    tokenHash: string;
    expiresAt: string;
    readOnly: true;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const sessRes = await this.db.query<{
      brand_preset: ShowroomBrandPreset;
      currency: ShowroomCurrency;
      style: string;
      palette_index: number | string;
      budget_amount: number | string;
      strict_budget: boolean | number;
      concept_tier: string;
      state_json: string;
      revision: number | string;
    }>(
      `SELECT brand_preset, currency, style, palette_index, budget_amount, strict_budget,
              concept_tier, state_json, revision
       FROM design_showroom_sessions WHERE id = $1 AND workspace_id = $2`,
      [params.sessionId, params.workspaceId],
    );
    const sess = sessRes.rows[0];
    if (!sess) {
      throw new NotFoundError(`Showroom session not found: ${params.sessionId}`);
    }

    const state = JSON.parse(sess.state_json) as {
      items?: ShowroomSelectedItem[];
      totalPrice?: number;
    };
    const hasSelected = (state.items ?? []).some((i) => i.selected);
    if (!hasSelected) {
      throw new PolicyBlockedError(
        "Cannot share showroom proposal without at least one selected item",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const rawToken = randomBytes(24).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const now = params.now ?? new Date();
    const ttlHours = Math.min(Math.max(1, params.ttlHours ?? 168), 720);
    const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000).toISOString();
    const shareId = randomUUID();

    const snapshotJson = JSON.stringify({
      sessionId: params.sessionId,
      brandPreset: sess.brand_preset,
      currency: sess.currency,
      style: sess.style,
      paletteIndex: Number(sess.palette_index),
      budgetAmount: Number(sess.budget_amount),
      strictBudget: Boolean(sess.strict_budget),
      conceptTier: sess.concept_tier,
      revision: Number(sess.revision),
      state,
      immutableReadOnly: true,
    });

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO design_showroom_shares
          (id, workspace_id, session_id, token_hash, snapshot_json, revoked, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7)`,
        [shareId, params.workspaceId, params.sessionId, tokenHash, snapshotJson, expiresAt, now.toISOString()],
      );
      await this.outbox.enqueue(
        {
          eventId: `showroom.design_shared:${shareId}`,
          workspaceId: params.workspaceId,
          eventType: "showroom.design_shared",
          payload: { shareId, sessionId: params.sessionId, expiresAt },
          now,
        },
        tx,
      );
    });

    return {
      shareId,
      shareToken: rawToken,
      tokenHash,
      expiresAt,
      readOnly: true,
    };
  }

  public async resolveShareToken(params: {
    workspaceId: string;
    actorUserId: string;
    shareToken: string;
    now?: Date;
  }): Promise<{
    shareId: string;
    expiresAt: string;
    readOnly: true;
    snapshot: Record<string, unknown>;
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "viewer");
    const tokenHash = createHash("sha256").update(params.shareToken.trim()).digest("hex");
    const res = await this.db.query<{
      id: string;
      snapshot_json: string;
      revoked: boolean | number;
      expires_at: string;
    }>(
      `SELECT id, snapshot_json, revoked, expires_at
       FROM design_showroom_shares
       WHERE workspace_id = $1 AND token_hash = $2`,
      [params.workspaceId, tokenHash],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError("Showroom share link not found in workspace");
    }
    const nowMs = (params.now ?? new Date()).getTime();
    if (Boolean(row.revoked) || Date.parse(row.expires_at) <= nowMs) {
      throw new PolicyBlockedError(
        "Showroom share link is revoked or expired",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    return {
      shareId: row.id,
      expiresAt: row.expires_at,
      readOnly: true,
      snapshot: JSON.parse(row.snapshot_json) as Record<string, unknown>,
    };
  }


  /**
   * A-018/C-013: public share resolution by capability token only.
   * No bearer token and no workspace membership: possession of the
   * high-entropy share token (stored only as SHA-256 hash) is the
   * authorization, bounded by revocation and expiry.
   */
  public async resolvePublicShareToken(params: {
    shareToken: string;
    now?: Date;
  }): Promise<{
    shareId: string;
    expiresAt: string;
    readOnly: true;
    snapshot: Record<string, unknown>;
  }> {
    if (!params.shareToken || params.shareToken.trim().length < 10) {
      throw new NotFoundError("Showroom share link not found");
    }
    const tokenHash = createHash("sha256").update(params.shareToken.trim()).digest("hex");
    const res = await this.db.query<{
      id: string;
      snapshot_json: string;
      revoked: boolean | number;
      expires_at: string;
    }>(
      `SELECT id, snapshot_json, revoked, expires_at
       FROM design_showroom_shares
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError("Showroom share link not found");
    }
    const nowMs = (params.now ?? new Date()).getTime();
    if (Boolean(row.revoked) || Date.parse(row.expires_at) <= nowMs) {
      throw new PolicyBlockedError(
        "Showroom share link is revoked or expired",
        "APPROVAL_REQUIRED",
        403,
      );
    }
    return {
      shareId: row.id,
      expiresAt: row.expires_at,
      readOnly: true,
      snapshot: JSON.parse(row.snapshot_json) as Record<string, unknown>,
    };
  }

  public async revokeSessionShares(params: {
    workspaceId: string;
    actorUserId: string;
    sessionId: string;
  }): Promise<{ sessionId: string; revokedCount: number }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    const res = await this.db.query(
      `UPDATE design_showroom_shares SET revoked = TRUE
       WHERE workspace_id = $1 AND session_id = $2 AND revoked = FALSE`,
      [params.workspaceId, params.sessionId],
    );
    return { sessionId: params.sessionId, revokedCount: res.rowCount };
  }

  /**
   * Bridges a consented showroom design session into canonical Customer 360 + optional pending order.
   */
  public async convertSessionToLeadAndOrder(params: {
    workspaceId: string;
    actorUserId: string;
    sessionId: string;
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    consentGranted: boolean;
    productIdForCheckout?: string;
    now?: Date;
  }): Promise<{
    customerId: string;
    sessionId: string;
    orderId: string | null;
    status: "lead_captured" | "lead_and_order_created";
  }> {
    await this.workspaces.assertWorkspaceAccess(params.workspaceId, params.actorUserId, "member");
    if (!params.consentGranted) {
      throw new PolicyBlockedError(
        "Customer consent is required before capturing lead or initiating commercial follow-up",
        "APPROVAL_REQUIRED",
        403,
      );
    }

    const sessCheck = await this.db.query<{ id: string }>(
      `SELECT id FROM design_showroom_sessions WHERE id = $1 AND workspace_id = $2`,
      [params.sessionId, params.workspaceId],
    );
    if (!sessCheck.rows[0]) {
      throw new NotFoundError(`Showroom session not found: ${params.sessionId}`);
    }

    const profile = await this.unifiedCommercial.upsertCustomerProfile({
      workspaceId: params.workspaceId,
      actorUserId: params.actorUserId,
      fullName: params.customerName,
      email: params.customerEmail,
      ...(params.customerPhone ? { phone: params.customerPhone } : {}),
      acquisitionSource: "ai_design_showroom",
      consentStatus: "granted",
      ...(params.now ? { now: params.now } : {}),
    });

    let orderId: string | null = null;
    if (params.productIdForCheckout?.trim()) {
      const order = await this.commerce.createOrder({
        workspaceId: params.workspaceId,
        productId: params.productIdForCheckout.trim(),
        customerRef: profile.normalizedEmail,
        ...(params.now ? { now: params.now } : {}),
      });
      orderId = order.id;
    }

    await this.outbox.enqueue({
      workspaceId: params.workspaceId,
      eventType: "showroom.design.converted",
      payload: {
        sessionId: params.sessionId,
        customerId: profile.customerId,
        orderId,
      },
      ...(params.now ? { now: params.now } : {}),
    });

    return {
      customerId: profile.customerId,
      sessionId: params.sessionId,
      orderId,
      status: orderId ? "lead_and_order_created" : "lead_captured",
    };
  }
}
