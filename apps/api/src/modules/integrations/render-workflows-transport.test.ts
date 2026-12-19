import { describe, it, expect, vi } from "vitest";
import { RenderWorkflowsAdapter } from "./external-adapters.js";
const input = {missionId:"m",taskId:"t",workspaceId:"ws",idempotencyKey:"k",
  taskName:"system.diagnostic.ping",artifactRefs:[]};
const response = () => new Response(JSON.stringify({id:"trn-verified",status:"pending"}),{status:202});
describe("Render task-run transport", () => {
  it("uses the official task-runs route, slug, array input and stable idempotency", async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => response());
    const a = new RenderWorkflowsAdapter({apiKey:"test-key",workflowSlug:"trinity-workflows",fetchImpl:f});
    await a.dispatchTask(input); await a.dispatchTask(input);
    const [url,init] = f.mock.calls[0]!;
    expect(url).toBe("https://api.render.com/v1/task-runs");
    const body=JSON.parse(String(init?.body));
    expect(body).toMatchObject({task:"trinity-workflows/triapp_dispatch",input:[input]});
    expect(body.idempotencyKey).toBe(JSON.parse(String(f.mock.calls[1]![1]?.body)).idempotencyKey);
  });
  it("chooses secondary only when explicitly selected",async()=>{
    const f=vi.fn<typeof fetch>().mockImplementation(async()=>response());
    const a=new RenderWorkflowsAdapter({activeAccount:"secondary",apiKey:"primary-test",workflowSlug:"primary",secondaryApiKey:"secondary-test",secondaryWorkflowSlug:"secondary",fetchImpl:f});
    expect((await a.dispatchTask(input)).executionBackend).toBe("render_secondary");
    expect(JSON.parse(String(f.mock.calls[0]![1]?.body)).task).toBe("secondary/triapp_dispatch");
  });
  it("does not fall back on timeouts, 5xx or 402",async()=>{
    for(const f of [vi.fn<typeof fetch>().mockRejectedValue(Error("timeout")),vi.fn<typeof fetch>().mockResolvedValue(new Response("",{status:500})),vi.fn<typeof fetch>().mockResolvedValue(new Response("",{status:402}))]){
      const a=new RenderWorkflowsAdapter({apiKey:"test-key",workflowSlug:"primary",backupEnabled:true,backupWebhookUrl:"https://example.test/webhook",backupSigningSecret:"x".repeat(32),fetchImpl:f});
      await expect(a.dispatchTask(input)).rejects.toThrow(); expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it("requires actual receipt and rejects arbitrary tasks and artifacts", async()=>{
    const f=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({status:"pending"}),{status:202}));
    const a=new RenderWorkflowsAdapter({apiKey:"test-key",workflowSlug:"primary",fetchImpl:f});
    await expect(a.dispatchTask({...input,taskName:"paid-video"})).rejects.toThrow();
    await expect(a.dispatchTask({...input,artifactRefs:["private"]})).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
    await expect(a.dispatchTask(input)).rejects.toThrow("receipt");
  });
  it("uses signed n8n backup only before any Render submission",async()=>{
    const f=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({jobId:"job-1",status:"submitted"}),{status:200}));
    const a=new RenderWorkflowsAdapter({backupEnabled:true,backupWebhookUrl:"https://example.test/webhook",backupSigningSecret:"x".repeat(32),fetchImpl:f});
    expect((await a.dispatchTask(input)).renderRunId).toBe("job-1");
    expect(f.mock.calls[0]![0]).toBe("https://example.test/webhook");
    expect((f.mock.calls[0]![1]?.headers as Record<string,string>)["X-Trinity-Signature"]).toMatch(/^[a-f0-9]{64}$/);
  });
});
