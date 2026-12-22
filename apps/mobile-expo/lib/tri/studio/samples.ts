import type { Mission, StudioProject } from "./model";

type Lang = "es" | "en";

/** Synthetic Studio projects and missions, shown only in demo mode and always labelled. None of it is real work. */
export function samples(language: Lang): { projects: StudioProject[]; missions: Mission[] } {
  const L = (es: string, en: string) => (language === "es" ? es : en);
  const H1 = "sha256:4be19a70c2d85f3361a0e9d7b2c41f08";
  const H2 = "sha256:9f2c41d07ab35e6618c0d4f1a7735b20";
  const H3 = "sha256:c07d5510e8aa4b92f6d31e0b5a9c2274";
  const criteria = (scores: number[]) => [
    { name: L("Fiel al brief", "True to the brief"), score: scores[0]!, max: 10 },
    { name: L("Composición", "Composition"), score: scores[1]!, max: 10 },
    { name: L("Marca: color y tono", "Brand: colour and tone"), score: scores[2]!, max: 10 },
    { name: L("Limpieza técnica", "Technical cleanliness"), score: scores[3]!, max: 10 },
  ];
  const projects: StudioProject[] = [
    {
      id: "sp-action-lab", name: L("Imágenes de lanzamiento", "Launch images"), forWhat: "ACTION LAB", kind: "image", stage: "review",
      updatedAt: "2026-12-22T14:10:00Z",
      brief: {
        goal: L("Presentar ACTION LAB como un taller práctico, no como un curso más.", "Present ACTION LAB as a hands-on workshop, not one more course."),
        audience: L("Dueños de pequeños negocios que quieren pasar de la idea a la acción.", "Small-business owners who want to move from idea to action."),
        message: L("Menos teoría. Un plan hecho esta semana.", "Less theory. A plan made this week."),
      },
      concepts: [
        { id: "c-signal", title: L("Señal", "Signal"), direction: L("Un solo haz de luz sobre la mesa de trabajo: foco y calma.", "A single beam of light on the workbench: focus and calm."), palette: ["#000000", "#1C1C1E", "#FF6A00"], imageKey: "signal", chosen: true },
        { id: "c-blueprint", title: L("Plano", "Blueprint"), direction: L("El plan visto desde arriba, con un hilo que une los pasos.", "The plan seen from above, with a thread joining the steps."), palette: ["#0B0B0C", "#3A3A3C", "#FF6A00"], imageKey: "blueprint", chosen: false },
        { id: "c-momentum", title: L("Impulso", "Momentum"), direction: L("Un trazo de luz en movimiento: energía sin ruido.", "A streak of light in motion: energy without noise."), palette: ["#000000", "#2C2C2E", "#FF8A33"], imageKey: "momentum", chosen: false },
      ],
      assets: [
        {
          id: "a-hero", title: L("Imagen principal", "Main image"),
          versions: [
            {
              id: "v-hero-1", version: 1, note: L("Primera producción", "First production"), contentHash: H1, createdAt: "2026-12-21T18:40:00Z", imageKey: "blueprint", decision: "none",
              quality: {
                inspector: "SENTINEL", inspected: L("El archivo final, a tamaño completo", "The final file, at full size"), inspectedHash: H1, inspectedAt: "2026-12-21T18:52:00Z",
                verdict: "failed", criteria: criteria([5, 7, 8, 6]),
                criticalDefects: [L("La dirección elegida era «Señal»; esta imagen sigue «Plano».", "The chosen direction was “Signal”; this image follows “Blueprint”.")],
              },
            },
            {
              id: "v-hero-2", version: 2, note: L("Rehecha según la dirección elegida", "Redone to the chosen direction"), contentHash: H2, createdAt: "2026-12-22T13:55:00Z", imageKey: "signal", decision: "none",
              quality: {
                inspector: "SENTINEL", inspected: L("El archivo final, a tamaño completo", "The final file, at full size"), inspectedHash: H2, inspectedAt: "2026-12-22T14:08:00Z",
                verdict: "passed", criteria: criteria([9, 9, 10, 8]), criticalDefects: [],
              },
            },
          ],
        },
        {
          id: "a-social", title: L("Variante para redes", "Social variant"),
          versions: [
            { id: "v-social-1", version: 1, note: L("Primera producción", "First production"), contentHash: H3, createdAt: "2026-12-22T14:02:00Z", imageKey: "momentum", decision: "none", quality: null },
          ],
        },
      ],
    },
    {
      id: "sp-petwise", name: L("Portada del cuaderno", "Workbook cover"), forWhat: "PETWISE", kind: "cover", stage: "brief", updatedAt: "2026-12-20T09:30:00Z",
      brief: {
        goal: L("Una portada que se entienda en miniatura.", "A cover that reads at thumbnail size."),
        audience: L("Personas que acaban de adoptar una mascota.", "People who have just adopted a pet."),
        message: L("Los primeros 30 días, paso a paso.", "The first 30 days, step by step."),
      },
      concepts: [], assets: [],
    },
  ];
  const missions: Mission[] = [
    {
      id: "m-104", title: L("Variante para redes de ACTION LAB", "ACTION LAB social variant"), status: "waiting_approval", agent: "TRINITY",
      description: L("Adaptar la imagen principal aprobada a formato vertical para redes, sin cambiar el mensaje.", "Adapt the approved hero image to a vertical social format without changing the message."),
      startedAt: "2026-12-22T13:58:00Z", costCents: 0, approvalId: "demo", artifactHash: H3, inspection: null,
      steps: [
        { title: L("Leer el brief y la dirección elegida", "Read the brief and the chosen direction"), status: "done" },
        { title: L("Producir la imagen", "Produce the image"), status: "done" },
        { title: L("Inspección independiente de SENTINEL", "Independent inspection by SENTINEL"), status: "waiting" },
        { title: L("Tu aprobación", "Your approval"), status: "waiting" },
      ],
    },
    {
      id: "m-103", title: L("Conectar el canal de YouTube", "Connect the YouTube channel"), status: "blocked", agent: "NEXUS",
      description: L("Vincular el canal existente para poder leer sus resultados. No se publica nada.", "Link the existing channel so its results can be read. Nothing is published."),
      startedAt: "2026-12-22T09:15:00Z", costCents: null,
      blockedReason: L("El canal no está conectado. Hace falta tu consentimiento en la cuenta de YouTube.", "The channel is not connected. Your consent in the YouTube account is needed."),
      steps: [
        { title: L("Comprobar la conexión", "Check the connection"), status: "blocked" },
        { title: L("Leer los datos del canal", "Read the channel data"), status: "waiting" },
      ],
    },
    {
      id: "m-105", title: L("Resumen semanal de prospectos", "Weekly prospect summary"), status: "running", agent: "Hermes",
      startedAt: "2026-12-22T16:20:00Z", costCents: 0,
      steps: [
        { title: L("Reunir los prospectos de la semana", "Gather this week's prospects"), status: "done" },
        { title: L("Ordenarlos por prioridad", "Rank them by priority"), status: "running" },
        { title: L("Escribir el resumen", "Write the summary"), status: "waiting" },
      ],
    },
    {
      id: "m-102", title: L("Imagen principal de ACTION LAB, versión 2", "ACTION LAB main image, version 2"), status: "completed", agent: "TRINITY",
      startedAt: "2026-12-22T13:40:00Z", finishedAt: "2026-12-22T14:08:00Z", costCents: 0, artifactHash: H2, inspection: "passed",
      steps: [
        { title: L("Rehacer según «Señal»", "Redo to “Signal”"), status: "done" },
        { title: L("Inspección independiente de SENTINEL", "Independent inspection by SENTINEL"), status: "done" },
      ],
    },
    {
      id: "m-101", title: L("Borrador del interior del cuaderno", "Workbook interior draft"), status: "completed", agent: "TRINITY",
      startedAt: "2026-12-21T10:00:00Z", finishedAt: "2026-12-21T10:45:00Z", costCents: 0, artifactHash: null, inspection: null,
      steps: [{ title: L("Escribir el borrador", "Write the draft"), status: "done" }],
    },
    {
      id: "m-100", title: L("Imagen principal de ACTION LAB, versión 1", "ACTION LAB main image, version 1"), status: "failed", agent: "TRINITY",
      startedAt: "2026-12-21T18:20:00Z", finishedAt: "2026-12-21T18:52:00Z", costCents: 0, artifactHash: H1, inspection: "failed",
      steps: [
        { title: L("Producir la imagen", "Produce the image"), status: "done" },
        { title: L("Inspección independiente de SENTINEL", "Independent inspection by SENTINEL"), status: "failed" },
      ],
    },
  ];
  return { projects, missions };
}
