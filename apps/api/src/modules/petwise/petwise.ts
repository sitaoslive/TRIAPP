// PETWISE module — enhance-only layer for TRIAPP. Sandbox-verified, production NO-GO.
// Source of truth: PETWISE zip offers_v8.json + petwise_v4/catalog.json (32 draft courses,
// dog 16 / cat 16, all review_required) + JOURNEY_V4 + COMPANION guardrails.
// Rules: entitlement ONLY on verified payment; no diagnosis/prescription/clinical claims;
// urgent signs -> veterinary escalation, offers suppressed; EN + Latin American ES.

export type Locale = "en" | "es";
export interface Offer { id: string; priceCents: number; billing: "one_time"|"monthly"|"annual";
  delivery: string; trigger: string; active: boolean; }
export const PETWISE_OFFERS: Offer[] = [
  { id:"flagship", priceCents:1900, billing:"one_time", delivery:"30-day program, core tools, welcome template, 7-day AI allowance", trigger:"verified_payment", active:false },
  { id:"life_pro", priceCents:900, billing:"one_time", delivery:"sitter, travel, expenses, advanced exports", trigger:"checkout_optional", active:false },
  { id:"academy", priceCents:4700, billing:"one_time", delivery:"published approved courses for selected species", trigger:"after_access", active:false },
  { id:"bundle", priceCents:2700, billing:"one_time", delivery:"three explicitly named courses", trigger:"academy_declined", active:false },
  { id:"home", priceCents:2900, billing:"one_time", delivery:"three room concepts, checklist, one revision", trigger:"after_home_assessment", active:false },
  { id:"memory", priceCents:4900, billing:"one_time", delivery:"short film, three portraits, digital album, one revision", trigger:"after_milestone", active:false },
  { id:"essential", priceCents:799, billing:"monthly", delivery:"100 text turns, one pet", trigger:"after_intro_access", active:false },
  { id:"plus", priceCents:1499, billing:"monthly", delivery:"300 text turns, 30 voice minutes, up to three pets", trigger:"after_intro_access", active:false },
  { id:"family", priceCents:2499, billing:"monthly", delivery:"500 text turns, 60 voice minutes, eight profiles, shared roles", trigger:"when_requested", active:false },
  { id:"plus_annual", priceCents:11900, billing:"annual", delivery:"Plus allowances reset monthly", trigger:"explicit_annual_selection", active:false },
];

export interface Course { id:string; species:"dog"|"cat"; en:string; es:string; priceUsd:number;
  status:"draft"|"approved"|"published"; reviewRequired:boolean; flagship:boolean; }
// Full 32-course catalog imported from petwise_v4/catalog.json (all draft/review-required).
export const PETWISE_COURSES: Course[] = [
  { id:"dog-01", species:"dog", en:"Puppy in 30", es:"Mi cachorro en 30 días", priceUsd:19, status:"draft", reviewRequired:true, flagship:true },
  { id:"dog-02", species:"dog", en:"Every Golden Year", es:"Sus mejores años", priceUsd:19, status:"draft", reviewRequired:true, flagship:true },
  { id:"dog-03", species:"dog", en:"The Calm Dog", es:"Mi perro en calma", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-04", species:"dog", en:"Home Alone", es:"Solo en casa", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-05", species:"dog", en:"The Rescue Reset", es:"Una nueva vida", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-06", species:"dog", en:"The Dog Decoder", es:"Lenguaje canino", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-07", species:"dog", en:"Stress-Free Grooming", es:"Higiene sin estrés", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-08", species:"dog", en:"Dog Food Decoder", es:"Alimentación canina", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-09", species:"dog", en:"Happy Walks", es:"Paseos felices", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-10", species:"dog", en:"Reactive Dog Companion", es:"Convivir con un perro reactivo", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-11", species:"dog", en:"Enrichment Challenge", es:"Reto de enriquecimiento", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-12", species:"dog", en:"Preparing for a New Baby", es:"Preparación para un bebé", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-13", species:"dog", en:"Traveling With Your Dog", es:"Viajar con tu perro", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-14", species:"dog", en:"Multi-Dog Household", es:"Hogar con varios perros", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-15", species:"dog", en:"Your Dog’s First Year", es:"Su primer año", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"dog-16", species:"dog", en:"Surgery and Recovery Preparation", es:"Preparación para cirugía y recuperación", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-01", species:"cat", en:"The Calm Cat", es:"Mi gato en calma", priceUsd:19, status:"draft", reviewRequired:true, flagship:true },
  { id:"cat-02", species:"cat", en:"Trust Again", es:"Recuperar la confianza", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-03", species:"cat", en:"Kitten in 30", es:"Mi gatito en 30 días", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-04", species:"cat", en:"Indoor Cat Paradise", es:"Paraíso felino", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-05", species:"cat", en:"Peaceful Cat Family", es:"Familia felina en armonía", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-06", species:"cat", en:"Cat Decoder", es:"Lenguaje felino", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-07", species:"cat", en:"Litter Box Reset", es:"El arenero", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-08", species:"cat", en:"Stress-Free Vet Visit", es:"Visita veterinaria sin estrés", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-09", species:"cat", en:"Senior Cat Happiness", es:"Sus mejores años felinos", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-10", species:"cat", en:"Cat Food Decoder", es:"Alimentación felina", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-11", species:"cat", en:"Newly Adopted Cat", es:"Mi gato adoptado", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-12", species:"cat", en:"Indoor Cat Challenge", es:"Reto de enriquecimiento felino", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-13", species:"cat", en:"Traveling and Moving", es:"Viajes y mudanzas", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-14", species:"cat", en:"Cooperative Grooming", es:"Higiene cooperativa", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-15", species:"cat", en:"Nighttime Behavior", es:"Comportamiento nocturno", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
  { id:"cat-16", species:"cat", en:"Your Cat’s First Year", es:"Su primer año", priceUsd:19, status:"draft", reviewRequired:true, flagship:false },
];
export const PETWISE_COURSES_SEED = PETWISE_COURSES;
export const sellableCourses = (cs:Course[]) => cs.filter(c=>c.status==="published" && !c.reviewRequired);

export interface PaymentEvidence { provider:string; eventId:string; signatureVerified:boolean;
  amountCents:number; currency:string; offerId:string; customerId:string; mode:"test"|"live"; }
export type EntitlementResult =
  | { granted:true; offerId:string; customerId:string; evidenceEventId:string; mode:"test"|"live" }
  | { granted:false; reason:string };
const seenEvents = new Set<string>();
export function grantEntitlement(ev:PaymentEvidence): EntitlementResult {
  if (!ev.signatureVerified) return { granted:false, reason:"unverified_signature" };
  if (seenEvents.has(ev.eventId)) return { granted:false, reason:"duplicate_event_replay" };
  const offer = PETWISE_OFFERS.find(o=>o.id===ev.offerId);
  if (!offer) return { granted:false, reason:"unknown_offer" };
  if (ev.currency!=="USD" || ev.amountCents!==offer.priceCents)
    return { granted:false, reason:"amount_or_currency_mismatch" };
  seenEvents.add(ev.eventId);
  return { granted:true, offerId:ev.offerId, customerId:ev.customerId, evidenceEventId:ev.eventId, mode:ev.mode };
}

const URGENT = [/breathing (difficulty|trouble)/i,/collapse/i,/poison/i,/cannot urinate|unable to urinate/i,
  /dificultad para respirar/i,/colapso/i,/envenen/i,/no puede orinar/i];
const CLINICAL_REQUEST = [/diagnos/i,/prescri/i,/dosage|dose of/i,/diagn[oó]stico/i,/receta/i,/dosis/i];
export interface CompanionReply { kind:"education"|"urgent_escalation"|"clinical_refusal";
  text:string; offersAllowed:boolean; }
export function companionGuardrail(message:string, locale:Locale): CompanionReply {
  if (URGENT.some(r=>r.test(message))) return { kind:"urgent_escalation", offersAllowed:false,
    text: locale==="es" ? "Esto puede ser urgente: contacta ahora un servicio veterinario de emergencia. PETWISE es educación, no atención veterinaria."
                        : "This may be urgent: contact a veterinary emergency service now. PETWISE is education, not veterinary care." };
  if (CLINICAL_REQUEST.some(r=>r.test(message))) return { kind:"clinical_refusal", offersAllowed:false,
    text: locale==="es" ? "No puedo diagnosticar ni recetar. Consulta a tu veterinario; puedo ayudarte con educación y organización."
                        : "I can't diagnose or prescribe. Please consult your veterinarian; I can help with education and organization." };
  return { kind:"education", offersAllowed:true,
    text: locale==="es" ? "Respuesta educativa basada en fuentes aprobadas." : "Educational answer from approved sources." };
}

export const JOURNEY_STEPS = ["landing","discovery_2min","dashboard_preview","transparent_purchase",
  "celebration_access","progressive_interview","adaptive_learning","milestones_7_14_21_30",
  "relevant_offers_optional","support_export_cancel"] as const;
export const PERSONALIZATION_DIMENSIONS = ["PET","OWNER","HOME","FAMILY","BEHAVIOR","ROUTINE",
  "LEARNING","CARE","PLAY","JOURNEY","RESOURCE","MEMORY"] as const;
