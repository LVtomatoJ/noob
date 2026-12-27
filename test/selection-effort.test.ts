import { expect, test } from "bun:test";
import { chatMenu, findModel, modelCatalog, modelKey, modelPatchProblem, modelsShown, resolveSelection, retryModelProblem, type ModelChoice, type ModelSettings } from "../app/models";
import { chatFields } from "../cloud/src/request";
import { localHub } from "./hub-local";

const astra: ModelChoice = { id: "codex:gpt-6.3-astra", name: "GPT-6.3 Astra", deep: true, efforts: ["low", "high", "persistent"], defaultEffort: "high" };
const carbon: ModelChoice = { id: "agy:gemini-4-carbon-low", name: "Gemini 4 Carbon", fast: true, efforts: ["low", "medium", "high"], defaultEffort: "low",
  variants: { low: "gemini-4-carbon-low", medium: "gemini-4-carbon-medium", high: "gemini-4-carbon-high" } };
const oldMedium = "agy:gemini-4-carbon-medium";
const settings: ModelSettings = {
  router: [oldMedium, astra.id], judge: ["codex", "agy"], defaults: {}, areas: { app: { agy: "custom-low" } }, orders: {},
  catalog: [astra, carbon, { id: "codex:gpt-6.2-sol", name: "GPT-6.2 Sol", fast: true, efforts: ["high"] }],
};

test("provider catalogs replace only their own built-ins and keep configured choices in order", () => {
  const choices = modelCatalog(settings);
  expect(choices.map(c => c.id)).toEqual([oldMedium, astra.id, "agy:custom-low", "codex:gpt-6.2-sol", "claude:claude-haiku-5-5", "claude:claude-sonnet-5-6", "claude:claude-opus-5-6"]);
  expect(choices[0]).toMatchObject({ name: carbon.name, defaultEffort: "medium", variants: carbon.variants });
  expect(modelKey(oldMedium)).toBe(modelKey(carbon.id));
  expect(modelKey("codex:custom-low")).toBe("codex:custom-low");
  expect(modelKey("agy:custom-low")).toBe("agy:custom-low");
  const chat = chatMenu(settings.router, choices, cli => cli !== "claude", { [oldMedium]: "low" });
  expect(chat[0]).toEqual({ id: oldMedium, name: carbon.name, efforts: carbon.efforts, variants: carbon.variants, defaultEffort: "low", routeEffort: "low" });
  expect(chat[1]).toEqual(astra);
  expect(chat.some(c => c.id.startsWith("claude:"))).toBe(false);
  expect(carbon.defaultEffort).toBe("low");
  expect(modelCatalog({ ...settings, catalog: undefined }).find(c => c.id === oldMedium)?.name).toBe("Gemini 4 Carbon Medium");
});

test("effort is independent and never guesses what a provider supports", () => {
  const list = [astra, carbon];
  expect(findModel(list, oldMedium)).toMatchObject({ id: carbon.id, effort: "medium" });
  expect(findModel(list, oldMedium, "high")).toMatchObject({ id: carbon.id, effort: "high" });
  expect(findModel(list, astra.id, "ultra")?.effort).toBeUndefined();
  expect(resolveSelection(list, oldMedium)).toEqual({ cli: "agy", model: "gemini-4-carbon-medium" });
  expect(resolveSelection(list, carbon.id, "high")).toEqual({ cli: "agy", model: "gemini-4-carbon-high" });
  expect(resolveSelection(list, astra.id, "persistent")).toEqual({ cli: "codex", model: "gpt-6.3-astra", effort: "persistent" });
  expect(resolveSelection(list, astra.id, "max")).toBeUndefined();
  expect(resolveSelection(list, "codex:unknown", "low")).toBeUndefined();
  expect(resolveSelection(list, "agy:gemini-4-carbon-xhigh")).toBeUndefined();
  expect(resolveSelection([{ ...carbon, variants: { low: "--flag" } }], carbon.id, "low")).toBeUndefined();
  expect(resolveSelection([{ ...carbon, variants: { low: "gemini-4-carbon-low" } }], carbon.id, "medium")).toBeUndefined();
});

test("a cold primary groups its two known Carbon variants, and a live listing takes precedence", () => {
  const cold = modelCatalog({ ...settings, catalog: [] });
  const rows = cold.filter(c => c.id.includes("gemini-4-carbon"));
  expect(rows.map(c => c.name)).toEqual(["Gemini 4 Carbon"]);
  expect(rows[0].efforts).toEqual(["low", "medium"]);
  expect(resolveSelection(cold, oldMedium, "low")).toEqual({ cli: "agy", model: "gemini-4-carbon-low" });
  expect(resolveSelection(cold, oldMedium, "high")).toBeUndefined();
  const listed = modelCatalog({ ...settings, router: [carbon.id], catalog: [{ ...carbon, efforts: ["low"], variants: { low: "gemini-4-carbon-low" } }] });
  expect(resolveSelection(listed, carbon.id, "medium")).toBeUndefined();
});

test("independent chat, task and review efforts are projected and cleared without mutating the original settings", () => {
  const base: ModelSettings = { ...settings, routerEfforts: { [astra.id]: "persistent" }, judgeEfforts: { [astra.id]: "high" }, efforts: { app: { agy: "medium" } } };
  const patch = { router: { efforts: { [astra.id]: null, [oldMedium]: "low" } }, clis: { efforts: { app: { agy: null, codex: "persistent" } } } } as const;
  expect(modelPatchProblem(patch)).toBeUndefined();
  const result = modelsShown(base, patch);
  expect(result.routerEfforts).toEqual({ [oldMedium]: "low" });
  expect(result.judgeEfforts).toEqual({ [astra.id]: "high" });
  expect(result.efforts?.app).toEqual({ agy: null, codex: "persistent" });
  expect(base.efforts?.app?.agy).toBe("medium");
  expect(base.routerEfforts?.[astra.id]).toBe("persistent");
  for (const malformed of [{ router: { efforts: { bad: "medium" } } }, { judge: { efforts: { [astra.id]: "quick" } } },
    { clis: { efforts: { app: { other: "max" } } } }, { clis: { efforts: { app: { agy: "--help" } } } }]) expect(modelPatchProblem(malformed)).toBeDefined();
});

test("Worker preserves model and effort independently, and never includes an execution pick with ask", async () => {
  const { owner, machine } = await localHub();
  const fields = { model: astra.id, effort: "persistent", run_model: carbon.id, run_effort: "high" };
  const send = (overrides: object) => owner("/api/messages", { body: { text: "check it", ...fields, ...overrides } });
  expect((await send({})).json).toMatchObject(fields);
  const asked = (await send({ mode: "ask" })).json;
  expect(asked).toMatchObject({ mode: "ask", model: astra.id, effort: "persistent" });
  expect(asked).not.toHaveProperty("run_model");
  expect(asked).not.toHaveProperty("run_effort");
  expect((await machine("/api/host/inbox")).json.items[0].event).toMatchObject(fields);
  expect(chatFields(undefined, undefined, undefined, "high", "high")).toEqual({});
  expect(chatFields(undefined, astra.id, carbon.id, "--invalid", {})).toEqual({ model: astra.id, run_model: carbon.id });
});

test("settings and retry reject impossible runner levels even before a model list is available", async () => {
  const { owner, machine } = await localHub();
  const c = "claude:claude-opus-5-6";
  expect(chatFields(undefined, c, carbon.id, "persistent", "ultra")).toEqual({ model: c, run_model: carbon.id });
  expect(retryModelProblem("claude", "claude-opus-5-6", "minimal")).toBe("invalid effort");
  const put = (body: object) => owner("/api/settings", { method: "PUT", body });
  expect((await put({ clis: { efforts: { general: { agy: "persistent" } } } })).status).toBe(400);
  expect((await put({ judge: { efforts: { [c]: "ultra" } } })).status).toBe(400);
  const change = { router: { efforts: { [astra.id]: "persistent" } } };
  expect((await put(change)).json.current).toEqual(change);
  expect((await machine("/api/host/inbox")).json.items.map((job: any) => job.patch)).toEqual([change]);
  expect((await owner("/api/status")).json.hub.effort).toBe(true);
});
