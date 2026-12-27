/**
 * Agent-runtime model catalog shared by apps (web settings dropdown, api
 * validation, seeds). The provider discriminates the endpoint, resolved in
 * code (`PROVIDER_BASE_URLS`) — never stored user-editable. Anthropic-protocol
 * providers speak Messages directly; `openai` speaks Chat Completions and is
 * fronted by apps/api's in-repo Anthropic→OpenAI translator, so the runner's
 * ANTHROPIC_BASE_URL still targets an Anthropic-shaped endpoint. `gemini`
 * follows the same gateway pattern (Vertex `generateContent` under ADC) — see
 * /v1/gemini-gateway. Meta tasks
 * (titles, summaries) always stay on platform creds regardless of this catalog.
 */

export const AGENT_MODEL_PROVIDERS = [
  'anthropic',
  'openai',
  'gemini',
  'baseten',
  'fireworks',
  'ollama',
  'openrouter',
] as const;

export type AgentModelProvider = (typeof AGENT_MODEL_PROVIDERS)[number];

/** Shared model for terse meta-calls: workstream/thread titles, status headlines, app summaries. */
export const META_SUMMARY_MODEL = 'gpt-6-luna';

export type AgentModelCatalogEntry = {
  provider: AgentModelProvider;
  model: string;
  label: string;
};

/** Provider → Anthropic-protocol base URL the runner's SDK talks to. For
 *  `openai` that's our own translator; the pod learns it at run start via the
 *  model-credential endpoint, which resolves the api's own address at run
 *  time (WORKSPACE_API_URL → API_BASE_URL) —
 *  not a constant here, because the api's address differs per environment. */
export const PROVIDER_BASE_URLS: Record<AgentModelProvider, string | null> = {
  anthropic: null, // first-party — no override
  openai: null, // served by apps/api's /v1/model-gateway — per-env, never static
  gemini: null, // served by apps/api's /v1/gemini-gateway — per-env, never static
  baseten: 'https://inference.baseten.co',
  fireworks: 'https://api.fireworks.ai/inference',
  ollama: 'https://ollama.com',
  openrouter: 'https://openrouter.ai/api',
};

/** Curated defaults; the web picker also accepts free-text slugs. */
export const AGENT_MODEL_CATALOG: AgentModelCatalogEntry[] = [
  { provider: 'anthropic', model: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
  { provider: 'anthropic', model: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { provider: 'anthropic', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { provider: 'anthropic', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { provider: 'openai', model: 'gpt-6-astra', label: 'GPT-6 Astra' },
  { provider: 'openai', model: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { provider: 'openai', model: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { provider: 'openai', model: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { provider: 'gemini', model: 'gemini-4-argon', label: 'Gemini 4 Argon' },
  { provider: 'gemini', model: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { provider: 'baseten', model: 'zai-org/GLM-5.3', label: 'GLM 5.3' },
  { provider: 'baseten', model: 'zai-org/GLM-5.3-Flash', label: 'GLM 5.3 Flash' },
  { provider: 'baseten', model: 'deepseek-ai/DeepSeek-V4.1-Flash', label: 'DeepSeek V4.1 Flash' },
  { provider: 'baseten', model: 'deepseek-ai/DeepSeek-V4-Pro-0813', label: 'DeepSeek V4 Pro' },
  { provider: 'baseten', model: 'moonshotai/Kimi-K3', label: 'Kimi K3' },
  { provider: 'baseten', model: 'meta-models/muse-spark-open', label: 'Muse Spark Open' },
  {
    provider: 'baseten',
    model: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B',
    label: 'Nemotron 3.5 Super VL',
  },
  { provider: 'baseten', model: 'reflection/Beam-1.0', label: 'Beam' },
  {
    provider: 'fireworks',
    model: 'accounts/fireworks/models/muse-spark-open',
    label: 'Muse Spark Open',
  },
  { provider: 'fireworks', model: 'accounts/fireworks/models/ember-1', label: 'Ember-1' },
  {
    provider: 'fireworks',
    model: 'accounts/fireworks/models/deepseek-v4p1-flash',
    label: 'DeepSeek V4.1 Flash',
  },
  { provider: 'fireworks', model: 'accounts/fireworks/models/glm-5p3', label: 'GLM 5.3' },
  {
    provider: 'fireworks',
    model: 'accounts/fireworks/models/glm-5p3-flash',
    label: 'GLM 5.3 Flash',
  },
  { provider: 'ollama', model: 'glm-5.3', label: 'GLM 5.3' },
  { provider: 'ollama', model: 'glm-5.3-flash', label: 'GLM 5.3 Flash' },
  { provider: 'ollama', model: 'deepseek-v4-pro:0813', label: 'DeepSeek V4 Pro' },
  { provider: 'ollama', model: 'deepseek-v4-flash:0731', label: 'DeepSeek V4 Flash' },
  { provider: 'ollama', model: 'gpt-oss:120b', label: 'GPT-OSS 120B' },
  { provider: 'openrouter', model: 'openrouter/auto', label: 'OpenRouter Auto' },
  { provider: 'openrouter', model: 'z-ai/glm-5.3', label: 'GLM 5.3' },
  { provider: 'openrouter', model: 'z-ai/glm-5.3-flash', label: 'GLM 5.3 Flash' },
  { provider: 'openrouter', model: 'moonshotai/kimi-k3', label: 'Kimi K3' },
  { provider: 'openrouter', model: 'xiaomi/mimo-v2.6-pro', label: 'MiMo V2.6 Pro' },
  { provider: 'openrouter', model: 'xiaomi/mimo-v2.6-flash', label: 'MiMo V2.6 Flash' },
];

/** The provider serving a catalog slug on the platform credential. Null when
 *  the slug is absent or maps to more than one provider (e.g. `glm-5.3` under
 *  baseten/ollama/openrouter) — an ambiguous slug has no platform route. */
export function platformProviderForModel(model: string): AgentModelProvider | null {
  const providers = new Set(
    AGENT_MODEL_CATALOG.filter((e) => e.model === model).map((e) => e.provider),
  );
  return providers.size === 1 ? ([...providers][0] as AgentModelProvider) : null;
}

export function isAgentModelProvider(v: string): v is AgentModelProvider {
  return (AGENT_MODEL_PROVIDERS as readonly string[]).includes(v);
}

export function modelsForProvider(provider: AgentModelProvider): AgentModelCatalogEntry[] {
  return AGENT_MODEL_CATALOG.filter((e) => e.provider === provider);
}

export function modelLabel(provider: AgentModelProvider, model: string): string | null {
  return (
    AGENT_MODEL_CATALOG.find((e) => e.provider === provider && e.model === model)?.label ?? null
  );
}
