// Auto-generated daily from OpenRouter public :free catalog + registry/providers.json
// Keeps docs/index.html strictly offline (default-src 'self'; connect-src 'none').
export const FREE_MODELS_UPDATED = "2026-12-25";
export const FREE_MODELS_DIFF = {
  "added": [],
  "removed": []
};
export const FREE_MODELS = [
  {
    "id": "openrouter/~z-ai/glm-latest:free",
    "provider": "openrouter",
    "name": "Z.ai: GLM Latest (free)",
    "context": 1048576,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/particle-ai/particle-1:free",
    "provider": "openrouter",
    "name": "Particle AI: Particle-1 (free)",
    "context": 1048576,
    "tools": true,
    "vision": true
  },
  {
    "id": "openrouter/prime-intellect/intellect-4:free",
    "provider": "openrouter",
    "name": "Prime Intellect: INTELLECT-4 (free)",
    "context": 1048576,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/z-ai/glm-5.3:free",
    "provider": "openrouter",
    "name": "Z.ai: GLM 5.3 (free)",
    "context": 1048576,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
    "provider": "openrouter",
    "name": "NVIDIA: Nemotron 3 Ultra (free)",
    "context": 1000000,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/nvidia/nemotron-3.5-lightning:free",
    "provider": "openrouter",
    "name": "NVIDIA: Nemotron 3.5 Lightning (free)",
    "context": 1000000,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/nvidia/nemotron-3.5-super-vl:free",
    "provider": "openrouter",
    "name": "NVIDIA: Nemotron 3.5 Super VL (free)",
    "context": 1000000,
    "tools": true,
    "vision": true
  },
  {
    "id": "openrouter/scaledown/toolcall:free",
    "provider": "openrouter",
    "name": "ScaleDown: Toolcall (free)",
    "context": 1000000,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/~recursive/flint-latest:free",
    "provider": "openrouter",
    "name": "Recursive: Flint Latest (free)",
    "context": 262144,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/google/gemma-4-26b-a4b-it:free",
    "provider": "openrouter",
    "name": "Google: Gemma 4 26B A4B  (free)",
    "context": 262144,
    "tools": true,
    "vision": true
  },
  {
    "id": "openrouter/google/gemma-4-31b-it:free",
    "provider": "openrouter",
    "name": "Google: Gemma 4 31B (free)",
    "context": 262144,
    "tools": true,
    "vision": true
  },
  {
    "id": "openrouter/liquid/lfm-3-1.7b:free",
    "provider": "openrouter",
    "name": "LiquidAI: LFM3-1.7B (free)",
    "context": 262144,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/recursive/flint-v1.1:free",
    "provider": "openrouter",
    "name": "Recursive: Flint 1.1 (free)",
    "context": 262144,
    "tools": true,
    "vision": false
  },
  {
    "id": "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "provider": "openrouter",
    "name": "NVIDIA: Nemotron 3 Nano Omni (free)",
    "context": 256000,
    "tools": true,
    "vision": true
  }
];
export const REGISTRY_PROVIDERS = [
  {
    "id": "openrouter",
    "name": "OpenRouter (:free)",
    "type": "cloud",
    "wire": "openai",
    "base": "https://openrouter.ai/api/v1",
    "keyEnv": "OPENROUTER_API_KEY",
    "fmaBuiltIn": true,
    "signupUrl": "https://openrouter.ai/keys",
    "notes": "Enforces :free slug and numeric zero pricing. Catalog auto-refreshed daily."
  },
  {
    "id": "nvidia",
    "name": "NVIDIA NIM",
    "type": "cloud",
    "wire": "openai",
    "base": "https://integrate.api.nvidia.com/v1",
    "keyEnv": "NVIDIA_API_KEY",
    "fmaBuiltIn": false,
    "signupUrl": "https://build.nvidia.com/",
    "notes": "OpenAI-compatible endpoint with free developer credits across open-weight models. Add via customProviders in fma.json."
  },
  {
    "id": "freepi",
    "name": "FreePi",
    "type": "cloud",
    "wire": "anthropic",
    "base": "https://inference.freepi.ai",
    "keyEnv": "FREEPI_API_KEY",
    "fmaBuiltIn": false,
    "signupUrl": "https://freepi.ai/",
    "notes": "Anthropic-compatible inference endpoint (works directly with Claude Code via ANTHROPIC_BASE_URL). Check current limits and terms before sending private code."
  },
  {
    "id": "groq",
    "name": "Groq",
    "type": "cloud",
    "wire": "openai",
    "base": "https://api.groq.com/openai/v1",
    "keyEnv": "GROQ_API_KEY",
    "fmaBuiltIn": true,
    "signupUrl": "https://console.groq.com/keys",
    "notes": "Fast OpenAI-compatible inference with a free developer tier (rate-limited per model)."
  },
  {
    "id": "gemini",
    "name": "Google Gemini API",
    "type": "cloud",
    "wire": "gemini",
    "base": "https://generativelanguage.googleapis.com",
    "keyEnv": "GEMINI_API_KEY",
    "fmaBuiltIn": true,
    "signupUrl": "https://aistudio.google.com/apikey",
    "notes": "Translated automatically to/from OpenAI and Anthropic formats by fma serve."
  },
  {
    "id": "cerebras",
    "name": "Cerebras",
    "type": "cloud",
    "wire": "openai",
    "base": "https://api.cerebras.ai/v1",
    "keyEnv": "CEREBRAS_API_KEY",
    "fmaBuiltIn": true,
    "signupUrl": "https://cloud.cerebras.ai/",
    "notes": "High-throughput OpenAI-compatible endpoint with a free tier."
  },
  {
    "id": "mistral",
    "name": "Mistral",
    "type": "cloud",
    "wire": "openai",
    "base": "https://api.mistral.ai/v1",
    "keyEnv": "MISTRAL_API_KEY",
    "fmaBuiltIn": true,
    "signupUrl": "https://console.mistral.ai/api-keys",
    "notes": "Free experiment tier via La Plateforme (check current rate limits)."
  },
  {
    "id": "github-models",
    "name": "GitHub Models",
    "type": "cloud",
    "wire": "openai",
    "base": "https://models.inference.ai.azure.com",
    "keyEnv": "GITHUB_TOKEN",
    "fmaBuiltIn": false,
    "signupUrl": "https://github.com/marketplace/models",
    "notes": "Free rate-limited prototyping using a GitHub account token. Add via customProviders in fma.json."
  },
  {
    "id": "cloudflare-workers-ai",
    "name": "Cloudflare Workers AI",
    "type": "cloud",
    "wire": "openai",
    "base": "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1",
    "keyEnv": "CLOUDFLARE_API_TOKEN",
    "fmaBuiltIn": false,
    "signupUrl": "https://dash.cloudflare.com/",
    "notes": "Daily free neuron allowance via OpenAI-compatible endpoint (replace <ACCOUNT_ID> in customProviders)."
  },
  {
    "id": "ollama",
    "name": "Ollama",
    "type": "local",
    "wire": "openai",
    "base": "http://127.0.0.1:11434/v1",
    "keyEnv": null,
    "fmaBuiltIn": true,
    "signupUrl": "https://ollama.com/download",
    "notes": "Runs 100% locally with no API key or rate limits. fma excludes :cloud / -cloud tags."
  },
  {
    "id": "lmstudio",
    "name": "LM Studio",
    "type": "local",
    "wire": "openai",
    "base": "http://127.0.0.1:1234/v1",
    "keyEnv": null,
    "fmaBuiltIn": true,
    "signupUrl": "https://lmstudio.ai/",
    "notes": "Runs 100% locally with a GUI and OpenAI-compatible server."
  }
];
export const FREE_OFFERS = [
  {
    "provider": "Google Cloud Free Trial",
    "category": "cloud-credit",
    "badge": "$300 Credits",
    "credit": "$300",
    "duration": "90 days",
    "cardRequired": true,
    "summary": "$300 in free credits for 90 days across Vertex AI, Compute Engine, Cloud Run, and BigQuery, plus Always Free limits after trial ends.",
    "url": "https://cloud.google.com/free",
    "verified": "2026-12-25"
  },
  {
    "provider": "AWS Free Tier & Credits",
    "category": "cloud-credit",
    "badge": "Up to $200",
    "credit": "Up to $200",
    "duration": "6–12 mo",
    "cardRequired": true,
    "summary": "Initial sign-up credits plus earnable credits via guided tasks for EC2, Lambda, RDS, S3, and Bedrock, alongside Always Free services.",
    "url": "https://aws.amazon.com/free/",
    "verified": "2026-12-25"
  },
  {
    "provider": "Microsoft Azure Free Account",
    "category": "cloud-credit",
    "badge": "$200 Credits",
    "credit": "$200",
    "duration": "30 days",
    "cardRequired": true,
    "summary": "$200 credit for 30 days on any Azure service (VMs, Azure OpenAI, Storage), plus 12 months of popular services within free caps.",
    "url": "https://azure.microsoft.com/en-us/free/",
    "verified": "2026-12-25"
  },
  {
    "provider": "DigitalOcean Free Trial",
    "category": "cloud-credit",
    "badge": "$200 Credits",
    "credit": "$200",
    "duration": "60 days",
    "cardRequired": true,
    "summary": "$200 credit for 60 days for new accounts to deploy Droplets, GPUs, App Platform, and self-hosted AI tools.",
    "url": "https://www.digitalocean.com/",
    "verified": "2026-12-25"
  },
  {
    "provider": "Oracle Cloud Always Free",
    "category": "cloud-credit",
    "badge": "$300 + Always Free",
    "credit": "$300",
    "duration": "30 days + Always Free",
    "cardRequired": true,
    "summary": "$300 trial credits for 30 days plus permanent Always Free ARM compute VMs and databases (card required for verification).",
    "url": "https://www.oracle.com/cloud/free/",
    "verified": "2026-12-25"
  },
  {
    "provider": "AWS Quick (Plus Trial)",
    "category": "trial",
    "badge": "1 Month Trial",
    "credit": "1 month",
    "duration": "1 month",
    "cardRequired": false,
    "summary": "Full 1-month Plus trial giving ~10x higher usage and storage limits across chat, research, flows, and desktop files (includes 10 agent hours).",
    "url": "https://aws.amazon.com/quick/",
    "verified": "2026-12-25"
  },
  {
    "provider": "NVIDIA NIM",
    "category": "trial",
    "badge": "Free Credits",
    "credit": "Trial credits",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Free developer API credits across open-weight LLMs on build.nvidia.com. Speed varies by model.",
    "url": "https://build.nvidia.com/",
    "verified": "2026-12-25"
  },
  {
    "provider": "Claude for Open Source — 6 months free",
    "category": "oss-grant",
    "badge": "6 Months Free",
    "credit": "6 mo Pro/Max",
    "duration": "6 months",
    "cardRequired": false,
    "summary": "6 months of Claude free. Eligibility: qualifying OSS maintainers (20+ external PR authors) or 100+ merged PRs in 12 months.",
    "url": "https://www.anthropic.com/news",
    "verified": "2026-12-25"
  },
  {
    "provider": "Codex for Open Source — 6 months Pro free",
    "category": "oss-grant",
    "badge": "6 Months Pro",
    "credit": "6 mo Pro",
    "duration": "6 months",
    "cardRequired": false,
    "summary": "6 months of ChatGPT Pro / Codex free. Eligibility: qualifying maintainers of widely used open-source projects (manual review).",
    "url": "https://openai.com/form/codex-for-oss/",
    "verified": "2026-12-25"
  },
  {
    "provider": "GitHub Student Developer Pack",
    "category": "oss-grant",
    "badge": "Student Free",
    "credit": "Copilot + credits",
    "duration": "While student",
    "cardRequired": false,
    "summary": "Free GitHub Copilot Pro, cloud credits, domains, and dev tools for verified students.",
    "url": "https://education.github.com/pack",
    "verified": "2026-12-25"
  },
  {
    "provider": "FreePi",
    "category": "endpoint",
    "badge": "Free Endpoint",
    "credit": "Free tier",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "DeepSeek V4.1 Flash (live-verified via /v1/models) and GLM 5.3 (user-reported unlimited). Anthropic-compatible for Claude Code.",
    "url": "https://freepi.ai/",
    "verified": "2026-12-25"
  },
  {
    "provider": "OpenRouter (:free)",
    "category": "endpoint",
    "badge": "Free API Tier",
    "credit": "Free slugs",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Permanent zero-cost :free model slugs including 1M-context and tool-calling models (rate-limited; refreshed daily below).",
    "url": "https://openrouter.ai/models?max_price=0",
    "verified": "2026-12-25"
  },
  {
    "provider": "Google AI Studio (Gemini API)",
    "category": "endpoint",
    "badge": "Free API Key",
    "credit": "Free RPM/RPD",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Free API key tier for Gemini Flash/Pro models. Check current RPM/RPD limits and data policy in AI Studio.",
    "url": "https://aistudio.google.com/apikey",
    "verified": "2026-12-25"
  },
  {
    "provider": "Groq",
    "category": "endpoint",
    "badge": "Free API Tier",
    "credit": "Free RPM/TPD",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Ultra-fast LPU inference on open-weight models with a rate-limited free key and no card required.",
    "url": "https://console.groq.com/keys",
    "verified": "2026-12-25"
  },
  {
    "provider": "Cerebras",
    "category": "endpoint",
    "badge": "Free API Tier",
    "credit": "Free tier",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "High-throughput OpenAI-compatible inference on open-weight models with a free developer tier.",
    "url": "https://cloud.cerebras.ai/",
    "verified": "2026-12-25"
  },
  {
    "provider": "Cloudflare Workers AI",
    "category": "endpoint",
    "badge": "Daily Free Tier",
    "credit": "Daily neurons",
    "duration": "Resets daily",
    "cardRequired": false,
    "summary": "Daily free neuron allowance running open-source models on Cloudflare's edge via OpenAI-compatible API.",
    "url": "https://dash.cloudflare.com/",
    "verified": "2026-12-25"
  },
  {
    "provider": "GitHub Models",
    "category": "endpoint",
    "badge": "Free Tier",
    "credit": "Rate-limited",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Free prototyping access to top models using your GitHub account token — zero card required.",
    "url": "https://github.com/marketplace/models",
    "verified": "2026-12-25"
  },
  {
    "provider": "Mistral La Plateforme",
    "category": "endpoint",
    "badge": "Free API Tier",
    "credit": "Experiment tier",
    "duration": "Ongoing",
    "cardRequired": false,
    "summary": "Free experiment API tier for Mistral models with OpenAI-compatible endpoints (check rate limits).",
    "url": "https://console.mistral.ai/api-keys",
    "verified": "2026-12-25"
  }
];
