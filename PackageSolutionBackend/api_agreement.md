# Unified Backend API Agreement

This document outlines all the available endpoints in the unified backend, running on port `8000`.

## Base URL
`http://localhost:8000`

---

## 1. DS (Datasphere Automator) Endpoints
**Prefix:** `/api/ds`

| Endpoint | Method | Description |
|---|---|---|
| `/api/ds/upload` | `POST` | Uploads one or more `.json` files, bundles them, and builds the initial graph state. |
| `/api/ds/instruct` | `POST` | Accepts a natural language instruction (`{ "instruction": "string" }`) and uses the multi-tier LLM agent. Returns either `{ "response_type": "PATCHES", "patches": [...] }` (applied instantly) or `{ "response_type": "KPI_PLAN", "kpi_plan": {...} }` (requires user approval). |
| `/api/ds/kpi-apply` | `POST` | Accepts an approved `KpiPlan` object and translates it into JSON patches applied to the `based_on` entity. |
| `/api/ds/export` | `GET` | Returns the current (modified) JSON state. |
| `/api/ds/state` | `GET` | Returns an object containing both the `original_json` and `current_json`. |
| `/api/ds/undo` | `POST` | Undoes the last instruction patch applied. |
| `/api/ds/redo` | `POST` | Redoes the last instruction patch reverted. |

### Datasphere CLI Direct Automation Endpoints
**Prefix:** `/api/ds/cli`

| Endpoint | Method | Description |
|---|---|---|
| `/api/ds/cli/status` | `GET` | Returns Node.js version, `@sap/datasphere-cli` version, cache status, supported object types, secrets status. |
| `/api/ds/cli/init-cache` | `POST` | Initializes / refreshes command cache schema with the target Datasphere tenant. |
| `/api/ds/cli/objects` | `GET` | Lists deployed objects in space by type (e.g., `space_id=RADH_S3P`, `object_type=analytic-models`). |
| `/api/ds/cli/read` | `POST` | Reads live CSN JSON definition directly from SAP Datasphere space into canvas session. |
| `/api/ds/cli/update` | `POST` | Performs live backup -> writes CSN temp file -> executes `datasphere objects <type> update` -> post-update verify -> temp cleanup -> audit log. |
| `/api/ds/cli/rollback` | `POST` | Restores object state in Datasphere using a previous live backup CSN file. |

### The Enterprise LLM Fallback Chain (6 Tiers)
The `/api/ds/instruct` endpoint utilizes a highly resilient, cost-optimized 6-tier LLM fallback chain:

1. **Tier 1 (Instant / Free):** Local Regex Engine. Catches standard renaming and formula patterns instantly (0ms latency, zero cost).
2. **Tier 2 (Primary):** `gemini-2.5-flash`. High capability via Google GenAI.
3. **Tier 3 (Primary Fallback):** `gemini-2.5-flash-lite`.
4. **Tier 4 (Groq Enterprise Fast):** `openai/gpt-oss-20b`. Ultra-fast fallback using Groq Enterprise OSS models.
5. **Tier 5 (Groq Enterprise Quality):** `openai/gpt-oss-120b`. High-quality Groq fallback.
6. **Tier 6 (OpenRouter Last Resort):** `google/gemma-3-12b-it:free` and `mistralai/mistral-7b-instruct:free`. Reliable free-tier models as a final safety net.


---

## 2. SAC (Junior BI Developer) Endpoints
**Prefix:** `/api/sac`

| Endpoint | Method | Description |
|---|---|---|
| `/api/sac/` | `GET` | Health check to verify the SAC router is running. |
| `/api/sac/recommend-charts` | `POST` | Accepts a list of models and streams back real-time chart recommendations and mock data via SSE (`text/event-stream`). |
| `/api/sac/generate-story` | `POST` | Accepts selected charts and generates a declarative JSON payload for a SAP Analytics Cloud (SAC) Story. |
| `/api/sac/simulate-drift` | `POST` | Compares old and new metadata schemas, finding missing fields and proposing automatic/manual repairs. |

---

## 3. PE (Package Explorer) Endpoints
**Prefix:** `/api/pe`

Source repository is configured via environment variables:
- `PE_SOURCE_GITHUB_REPO_URL` — full GitHub URL of the source repo
- `PE_SOURCE_GITHUB_TOKEN` — PAT with `Contents: read` access to the source repo

> Change these env vars anytime to switch source repositories. No code changes required.

---

### `POST /api/pe/pulljson`

Pulls KPI JSON files from the source GitHub repo. All JSON files inside each KPI folder are returned (one folder can contain multiple `.json` files). Folder matching is **case-insensitive**.

**Request Body:**
```json
{
  "kpi_names": ["Balance Sheet", "Profit and Loss"]
}
```
- `kpi_names` *(optional)*: list of KPI names to pull. If omitted or `null` → pulls **all** KPI folders found in the root.

**Response:**
```json
{
  "pulled": [
    {
      "kpi_name": "Balance Sheet",
      "folder_name": "Balance Sheet",
      "files": [
        { "file_name": "BalanceSheet.json", "content_base64": "<base64>" }
      ]
    }
  ],
  "failed": [
    { "kpi_name": "Unknown KPI", "error": "Folder 'Unknown KPI' not found in source repo." }
  ]
}
```

**Sample curl:**
```bash
curl -X POST http://localhost:8000/api/pe/pulljson \
  -H "Content-Type: application/json" \
  -d '{"kpi_names": ["Balance Sheet", "Profit and Loss"]}'
```

---

### `POST /api/pe/pushjson`

Pulls the selected KPI JSON files from the source repo, then pushes them to a user-supplied target GitHub repo under `Business Metrics Catalog/<kpi-folder-name>/`.

- Target repo URL and token are provided **at runtime** (not stored or configured in env).
- If a file already exists in the target folder, it is pushed with a numeric suffix: e.g. `BalanceSheet (1).json`, `BalanceSheet (2).json`.
- Supports pushing multiple `.json` files per KPI folder.

**Request Body:**
```json
{
  "target_repo_url": "https://github.com/your-org/target-repo",
  "target_token": "github_pat_...",
  "kpi_names": ["Balance Sheet", "Profit and Loss"]
}
```
- `target_repo_url` *(required)*: full URL of the target GitHub repository.
- `target_token` *(required)*: PAT with `Contents: read & write` access to the target repo.
- `kpi_names` *(optional)*: list of KPI names to export. If omitted or `null` → exports **all** KPIs.

**Response:**
```json
{
  "target_repo": "your-org/target-repo",
  "results": [
    {
      "kpi_name": "Balance Sheet",
      "pushed_files": ["Business Metrics Catalog/Balance Sheet/BalanceSheet.json"],
      "skipped_files": [],
      "error": null
    },
    {
      "kpi_name": "Profit and Loss",
      "pushed_files": ["Business Metrics Catalog/Profit and Loss/ProfitAndLoss (1).json"],
      "skipped_files": [],
      "error": null
    }
  ],
  "total_pushed": 2,
  "total_failed": 0
}
```

**Sample curl:**
```bash
curl -X POST http://localhost:8000/api/pe/pushjson \
  -H "Content-Type: application/json" \
  -d '{
    "target_repo_url": "https://github.com/your-org/target-repo",
    "target_token": "github_pat_your_token_here",
    "kpi_names": ["Balance Sheet", "Profit and Loss", "Accounts Payable"]
  }'
```

**To export ALL KPIs:**
```bash
curl -X POST http://localhost:8000/api/pe/pushjson \
  -H "Content-Type: application/json" \
  -d '{
    "target_repo_url": "https://github.com/your-org/target-repo",
    "target_token": "github_pat_your_token_here"
  }'
```
