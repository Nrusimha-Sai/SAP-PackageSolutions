import json
import os
import re
import time
import logging
from pydantic import BaseModel, Field
from services.kpi_scenario_engine import KpiScenarioEngine

logger = logging.getLogger(__name__)

# ─── Pydantic schema ──────────────────────────────────────────────────────────

class JSONPatch(BaseModel):
    op: str = Field(
        description=(
            "Patch op: 'add', 'remove', 'replace', "
            "'rename_key', 'rename_business_name', 'replace_string'."
        )
    )
    path: str = Field(
        default="",
        description="JSON Pointer path. Empty string for 'rename_business_name'.",
    )
    value: str | int | bool | dict | list | None = Field(default=None)
    column: str | None = Field(
        default=None,
        description="Only for 'rename_business_name': the technical column ID.",
    )


class KpiMeasure(BaseModel):
    technical_name: str = Field(description="e.g. AVG_SPEND_PER_UNIT")
    business_name: str = Field(description="e.g. Avg Spend per Unit")
    formula: str = Field(description='e.g. "SPEND" / CASE WHEN "Amount" = 0 THEN NULL ELSE "Amount" END')
    aggregation: str = Field(description="SUM, AVG, MIN, MAX, COUNT, or FORMULA")
    description: str = Field(description="Plain English explanation of what this measure calculates")


class KpiEntity(BaseModel):
    technical_name: str = Field(description="e.g. PURCHASE_KPI")
    business_name: str = Field(description="e.g. Purchase KPI")
    entity_type: str = Field(description="ANALYTICAL_FACT or ANALYTICAL_CUBE")
    based_on: str = Field(description="Exact entity ID from the schema to add calculated fields to")
    measures: list[KpiMeasure]
    dimensions: list[str] = Field(description="List of existing column IDs to include as dimensions")
    rationale: str = Field(description="Why these fields and formulas were chosen, referencing actual column names")


# ─── System Prompt ────────────────────────────────────────────────────────────

SYSTEM_PROMPT = """\
You are an expert SAP Datasphere JSON metadata transformation engine.
Read the user instruction and the schema summary, then decide:
1. Standard JSON modification -> response_type="PATCHES"
2. Complex KPI / calculated field generation -> response_type="KPI_PLAN"

=== MODE 1: STANDARD MODIFICATION (response_type="PATCHES") ===
Translate a plain-English instruction into JSON patch operations for a Datasphere Objects file.

SUPPORTED OPS:
1. add    - insert/overwrite. Use '-' to append to array.
2. remove - delete key at path.
3. replace - overwrite existing scalar.
4. rename_key - rename an object key (technical name change). "value" = new key name.
5. rename_business_name - set "column" to technical name, "value" to new label, "path" to "".
6. replace_string - "value" = {"search": "OLD", "replace": "NEW"}.

PATH RULES:
- RFC 6902 JSON Pointer: leading '/', segments separated by '/'.
- Use '*' to match all keys at that depth.
- Use '-' to append to array.
- Prefer specific entity IDs from schema_summary over '*'.

DATASPHERE STRUCTURE:
- definitions/{entity_id}/elements/{COL}: {"@EndUserText.label": "...", ...}
- definitions/{entity_id}/query/SELECT/columns: array, append with '-'
- businessLayerDefinitions/{entity_id}/measures/{COL}: {"text": "...", "measureType": "...", "formulaRaw": "..."}
- businessLayerDefinitions/{entity_id}/attributes/{COL}: {"text": "..."}

SPACE CHANGE:
  {"op":"replace_string","path":"/space","value":{"search":"OLD","replace":"NEW"}}
  {"op":"replace_string","path":"/definitions/*/space","value":{"search":"OLD","replace":"NEW"}}

=== MODE 2: KPI GENERATION (response_type="KPI_PLAN") ===
Trigger: user says "generate a KPI", "create a KPI", "build a calculated measure", "calculated column", or describes a complex formula.
IMPORTANT: ALL requests to create a calculated column or calculated measure MUST use MODE 2. Never use Mode 1 for this.

Rules:
1. Analyze the schema_summary. Always prefer Analytical Model entities (dataCategory: CUBE or ANALYTICAL_CUBE). NEVER apply KPIs to tables or standard views if an Analytical Model is present.
2. In "based_on", use the EXACT entity ID from the schema (this is where fields will be added).
3. FORMULA DERIVATION RULES:
   - If a 'MATCHED KPI SCENARIO — FORMULA IS MANDATORY' block is present in your context, you MUST use that exact formula verbatim in the 'formula' and 'formulaRaw' fields. Do NOT rewrite it or substitute columns not listed in the formula.
   - If NO matched scenario block is present, derive the formula yourself by analyzing the schema columns. Think step by step:
     a. What does the user want to calculate?
     b. Which columns in the schema are relevant?
     c. What mathematical/SQL operations are needed (arithmetic, aggregation, window functions, conditionals)?
     d. Does the formula need OVER(PARTITION BY ...) for per-group calculations?
     e. Are there division-by-zero risks that need CASE WHEN or NULLIF guards?
4. Use ONLY column names that actually exist in the schema_summary provided at runtime. HANA identifier syntax is mandatory: double-quote the identifier only, for example "COLUMN_NAME". NEVER wrap a column name in curly braces, square brackets, backticks, or a template token. `"{COLUMN_NAME}"` is invalid; the only valid form is `"COLUMN_NAME"`.
5. If a 'MATCHED KPI SCENARIO — FORMULA IS MANDATORY' block is present: use the MANDATORY FORMULA as-is. It is pre-validated. Do NOT apply your own SAP accounting logic on top of it.
6. For "average per X" or "ratio per group" calculations:
   - If it means average WITHIN each group: use SUM("col") OVER(PARTITION BY "group_col") / COUNT("group_col") OVER(PARTITION BY "group_col")
   - If it means simple ratio: use "numerator_col" / CASE WHEN "denominator_col" = 0 THEN NULL ELSE "denominator_col" END
7. For conditional logic (e.g. categorizing documents, applying thresholds): use CASE WHEN ... THEN ... ELSE ... END
8. For "reasoning", provide a concise summary of maximum 2 lines (under 35 words) explaining the KPI purpose. Never write long paragraphs.

Use ONLY column names that actually appear in the schema_summary provided at runtime.

OUTPUT FORMAT: Return ONLY valid JSON. No markdown fences, no extra text.

If MODE 1 (PATCHES):
{"response_type": "PATCHES", "patches": [{"op": "...", "path": "...", "value": "..."}]}

If MODE 2 (KPI_PLAN):
{"response_type": "KPI_PLAN", "kpi_plan": {"kpi_name": "KPI name", "reasoning": "Max 2-line summary of KPI purpose", "entities": [{"technical_name": "ENTITY_ID", "business_name": "Human Name", "entity_type": "ANALYTICAL_FACT", "based_on": "EXISTING_ENTITY_ID", "dimensions": ["COL1"], "rationale": "Why chosen", "measures": [{"technical_name": "COL_NAME", "business_name": "Human Name", "formula": "\"COL1\" / CASE WHEN \"COL2\" = 0 THEN NULL ELSE \"COL2\" END", "aggregation": "FORMULA", "description": "What it calculates"}]}]}}
"""


# ─── Schema compressor (token optimiser) ─────────────────────────────────────

def _compress_schema(schema_summary: dict, max_entities: int = 15) -> dict:
    priority, secondary = [], []
    for eid, edata in schema_summary.items():
        t = edata.get("type", "")
        if "Analytical Model" in t:
            priority.insert(0, (eid, edata))
        elif "Fact" in t or "Graphical" in t:
            priority.append((eid, edata))
        else:
            secondary.append((eid, edata))
    selected = dict((priority + secondary)[:max_entities])
    compressed = {}
    for eid, edata in selected.items():
        compressed[eid] = {
            "type": edata.get("type"),
            "label": edata.get("label"),
            "space": edata.get("space"),
            "elements": edata.get("elements", [])[:20],
        }
    return compressed


# ─── Tier 1: Local rule engine ────────────────────────────────────────────────

def _local_rules(instruction: str, schema_summary: dict) -> list[dict] | None:
    inst = instruction.strip()
    lower = inst.lower()

    def _find_target_entity() -> str:
        for eid, edata in schema_summary.items():
            if edata.get("type") == "Analytical Model":
                return eid
        for eid, edata in schema_summary.items():
            t = edata.get("type", "")
            if "Fact" in t or "Graphical" in t:
                return eid
        return "*"

    m = re.search(
        r'(?:change|rename|set|update)\s+(?:the\s+)?business\s+name\s+(?:of\s+)?(?:column\s+)?([a-zA-Z0-9_.]+)\s+to\s+(.+)',
        inst, re.IGNORECASE,
    )
    if m:
        col = m.group(1).strip()
        new_label = m.group(2).strip().strip('"\'')
        return [
            {"op": "rename_business_name", "column": col, "value": new_label, "path": ""},
            {"op": "rename_business_name", "column": col.upper(), "value": new_label, "path": ""},
        ]

    m = re.search(
        r'(?:change|rename|set|update)\s+(?:the\s+)?technical\s+name\s+(?:of\s+)?(?:column\s+)?([a-zA-Z0-9_.]+)\s+to\s+([a-zA-Z0-9_]+)',
        inst, re.IGNORECASE,
    )
    if m:
        old_col, new_col = m.group(1).strip(), m.group(2).strip()
        return [
            {"op": "rename_key", "path": f"/definitions/*/elements/{old_col}", "value": new_col},
            {"op": "rename_key", "path": f"/businessLayerDefinitions/*/attributes/{old_col}", "value": new_col},
            {"op": "rename_key", "path": f"/businessLayerDefinitions/*/measures/{old_col}", "value": new_col},
        ]

    m = re.search(
        r'(?:create\s+a?\s*)?calculated\s+(?:column|measure)\s+(?:named\s+)?["\']?([a-zA-Z0-9_]+)["\']?'
        r'\s+with\s+(?:the\s+)?business\s+name\s+["\']?([^"\']+)["\']?\s*using\s+(?:the\s+)?formula\s*[:\-]?\s*(.+)',
        inst, re.IGNORECASE | re.DOTALL,
    )
    if m:
        col_name = m.group(1).strip().upper()
        col_label = m.group(2).strip()
        formula = m.group(3).strip().rstrip('\\').strip()
        target = _find_target_entity()
        return [
            {"op": "add", "path": f"/definitions/{target}/elements/{col_name}",
             "value": {"@EndUserText.label": col_label,
                       "@AnalyticsDetails.measureType": {"#": "CALCULATION"},
                       "@Aggregation.default": {"#": formula}}},
            {"op": "add", "path": f"/definitions/{target}/query/SELECT/columns/-",
             "value": {"xpr": [formula], "as": col_name}},
            {"op": "add", "path": f"/businessLayerDefinitions/{target}/measures/{col_name}",
             "value": {"text": col_label,
                       "measureType": "AnalyticModelMeasureType.CalculatedMeasure",
                       "isAuxiliary": False,
                       "formulaRaw": formula,
                       "formula": formula,
                       "elements": {}}},
        ]

    m = re.search(
        r'(?:add\s+)?(?:a\s+)?calculated\s+(?:column|measure)\s+(?:named\s+)?["\']?([a-zA-Z0-9_]+)["\']?\s+with\s+(?:the\s+)?formula\s*[:\-]?\s*(.+)',
        inst, re.IGNORECASE | re.DOTALL,
    )
    if m:
        col_name = m.group(1).strip().upper()
        formula = m.group(2).strip()
        target = _find_target_entity()
        return [
            {"op": "add", "path": f"/definitions/{target}/elements/{col_name}",
             "value": {"@EndUserText.label": col_name.replace("_", " ").title(),
                       "@AnalyticsDetails.measureType": {"#": "CALCULATION"},
                       "@Aggregation.default": {"#": formula}}},
            {"op": "add", "path": f"/definitions/{target}/query/SELECT/columns/-",
             "value": {"xpr": [formula], "as": col_name}},
            {"op": "add", "path": f"/businessLayerDefinitions/{target}/measures/{col_name}",
             "value": {"text": col_name.replace("_", " ").title(),
                       "measureType": "AnalyticModelMeasureType.CalculatedMeasure",
                       "isAuxiliary": False,
                       "formulaRaw": formula,
                       "formula": formula,
                       "elements": {}}},
        ]

    if "standard hana table" in lower or "remove delta lake" in lower or "remove hdlf" in lower:
        patches = [
            {"op": "remove", "path": "/definitions/*/@DataWarehouse.persistence.hdlf.tableFormat"},
            {"op": "remove", "path": "/definitions/*/@DataWarehouse.delta"},
        ]
        for eid in schema_summary:
            patches.append({"op": "remove", "path": f"/definitions/{eid}_Delta"})
        return patches

    return None


# ─── LLM provider callers ─────────────────────────────────────────────────────

def _call_gemini(api_key: str, model: str, system_prompt: str, user_message: str) -> str:
    from google import genai
    from google.genai import types
    client = genai.Client(api_key=api_key)
    response = client.models.generate_content(
        model=model,
        contents=user_message,
        config=types.GenerateContentConfig(
            system_instruction=system_prompt,
            response_mime_type="application/json",
            temperature=0.0,
        ),
    )
    return response.text


def _call_groq(api_key: str, model: str, system_prompt: str, user_message: str) -> str:
    """Call Groq via raw httpx — no openai package required."""
    import httpx
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt + "\n\nIMPORTANT: Your entire response must be a single valid JSON object. No markdown, no prose."},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.0,
        "max_tokens": 4096,
    }
    with httpx.Client(timeout=60.0) as client:
        r = client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
        )
    if not r.is_success:
        raise RuntimeError(f"Groq {r.status_code}: {r.text[:500]}")
    return r.json()["choices"][0]["message"]["content"]


def _call_openai(api_key: str, model: str, system_prompt: str, user_message: str) -> str:
    """Call OpenAI directly via httpx."""
    import httpx
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt + "\n\nIMPORTANT: Your entire response must be a single valid JSON object. No markdown, no prose."},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.0,
        "response_format": {"type": "json_object"},
    }
    with httpx.Client(timeout=60.0) as client:
        r = client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
        )
    if not r.is_success:
        raise RuntimeError(f"OpenAI {r.status_code}: {r.text[:500]}")
    return r.json()["choices"][0]["message"]["content"]


def _call_openrouter(api_key: str, model: str, system_prompt: str, user_message: str) -> str:
    """Call OpenRouter via httpx — access to 200+ models including free ones."""
    import httpx
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt + "\n\nIMPORTANT: Your entire response must be a single valid JSON object. No markdown, no prose."},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0.0,
        "max_tokens": 4096,
    }
    with httpx.Client(timeout=60.0) as client:
        r = client.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "https://packagesolution.app",
                "X-Title": "DS Agent",
            },
            json=payload,
        )
    if not r.is_success:
        raise RuntimeError(f"OpenRouter {r.status_code}: {r.text[:500]}")
    return r.json()["choices"][0]["message"]["content"]


def _enforce_scenario_formula(
    kpi_plan: dict,
    scenario_match: dict,
    resolved_formula: str,
    log_fn=None,
) -> dict:
    """
    Layer 3 post-processor: forcibly replaces the formula in the LLM-generated
    KPI_PLAN with the pre-validated formula from the scenario knowledge base.
    This runs regardless of what the LLM produced, guaranteeing the correct formula.
    """
    if not kpi_plan or not resolved_formula:
        return kpi_plan

    scenario_col   = scenario_match.get("column_name", "")
    scenario_bname = scenario_match.get("business_name", "")

    entities = kpi_plan.get("entities", [])
    for entity in entities:
        measures = entity.get("measures", [])
        if not measures:
            continue
        # Replace the formula on the FIRST measure (the one directly requested)
        first = measures[0]
        old_formula = first.get("formula", "")
        first["formula"]    = resolved_formula
        first["formulaRaw"] = resolved_formula
        # Align technical and business names if not already set correctly
        if scenario_col and (not first.get("technical_name") or first.get("technical_name") == "CALCULATED_COLUMN"):
            first["technical_name"] = scenario_col
        if scenario_bname and (not first.get("business_name") or first.get("business_name") == "Calculated Column"):
            first["business_name"] = scenario_bname

        if log_fn:
            log_fn(
                f"[Scenario Enforcer] Formula replaced:\n"
                f"  LLM had: {old_formula}\n"
                f"  Enforced: {resolved_formula}"
            )
        break  # Only patch the first entity's first measure

    return kpi_plan


def _normalize_hana_identifier_quotes(kpi_plan: dict) -> dict:
    """Repair the common LLM placeholder form `"{COLUMN}"` to HANA `"COLUMN"`."""
    if not isinstance(kpi_plan, dict):
        return kpi_plan

    for entity in kpi_plan.get("entities", []):
        if not isinstance(entity, dict):
            continue
        for measure in entity.get("measures", []):
            if not isinstance(measure, dict):
                continue
            for key in ("formula", "formulaRaw"):
                formula = measure.get(key)
                if isinstance(formula, str):
                    measure[key] = re.sub(r'"\{([^{}"]+)\}"', r'"\1"', formula)
    return kpi_plan


def _parse_response(raw: str) -> dict:
    """Parse LLM response into a structured dict.
    Resilient: handles markdown fences, infers response_type if missing.
    """
    raw = raw.strip()
    # Strip markdown code fences if present
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    data = json.loads(raw)
    # Auto-infer response_type if LLM forgot to include it
    if "response_type" not in data:
        if "kpi_plan" in data:
            data["response_type"] = "KPI_PLAN"
        elif "patches" in data:
            data["response_type"] = "PATCHES"
        else:
            raise ValueError(
                f"LLM response has neither 'response_type', 'patches', nor 'kpi_plan'. "
                f"Keys found: {list(data.keys())}"
            )
    return data


# ─── Agent class ──────────────────────────────────────────────────────────────

class LLMAgent:
    """
    Multi-tier LLM agent with automatic fallback:
      Tier 1  -> Local regex rules (free, instant)
      Tier 2  -> OpenAI GPT-4o-mini (fast, reliable JSON)
      Tier 3  -> OpenAI GPT-4o (high capability)
      Tier 4  -> Gemini Flash (primary Google model)
      Tier 5  -> Groq OSS-120B (enterprise fallback)
      Tier 6  -> Groq OSS-20B (fast Groq fallback)
      Final   -> Human-readable error (all LLMs exhausted)
    """

    def __init__(self):
        from dotenv import load_dotenv
        env_path = os.path.join(os.path.dirname(__file__), '..', '.env')
        local_env_path = os.path.join(os.path.dirname(__file__), '..', '.env.local')
        root_env_path = os.path.join(os.path.dirname(__file__), '..', '..', '.env')
        if os.path.exists(root_env_path):
            load_dotenv(dotenv_path=root_env_path, override=True)
        if os.path.exists(env_path):
            load_dotenv(dotenv_path=env_path, override=True)
        if os.path.exists(local_env_path):
            load_dotenv(dotenv_path=local_env_path, override=True)
        load_dotenv(override=True)

        self.scenario_engine = KpiScenarioEngine()

        # Dynamic fallback chain: prioritize active OpenAI, Gemini, and Groq keys
        self.fallback_chain = [
            ("openai", "gpt-4o-mini", "OPENAI_API_KEY"),
            ("openai", "gpt-4o", "OPENAI_API_KEY"),
            ("gemini", os.environ.get("PRIMARY_MODEL", "gemini-3.6-flash"), "GEMINI_API_KEY"),
            ("gemini", "gemini-2.5-flash", "GEMINI_API_KEY"),
            ("groq", "openai/gpt-oss-120b", "GROQ_API_KEY"),
            ("groq", "openai/gpt-oss-20b", "GROQ_API_KEY"),
            ("groq", "llama-3.1-8b-instant", "GROQ_API_KEY"),
            ("openrouter", "mistralai/mistral-7b-instruct:free", "OPENROUTER_API_KEY"),
        ]

    def _log(self, msg: str):
        try:
            with open("llm_debug.txt", "a", encoding="utf-8") as f:
                f.write(f"[{time.strftime('%H:%M:%S')}] {msg}\n")
        except Exception:
            pass

    def _call_provider(self, provider: str, model: str, api_key: str,
                       system_prompt: str, user_message: str) -> str:
        if provider == "openai":
            return _call_openai(api_key, model, system_prompt, user_message)
        elif provider == "gemini":
            return _call_gemini(api_key, model, system_prompt, user_message)
        elif provider == "groq":
            return _call_groq(api_key, model, system_prompt, user_message)
        elif provider == "openrouter":
            return _call_openrouter(api_key, model, system_prompt, user_message)
        raise ValueError(f"Unknown provider: {provider}")


    def generate_action(self, instruction: str, schema_summary: dict, conversation_history: list[dict] = None) -> dict:
        # Reload .env so any freshly pasted API keys take effect immediately
        from dotenv import load_dotenv
        env_path = os.path.join(os.path.dirname(__file__), '..', '.env')
        local_env_path = os.path.join(os.path.dirname(__file__), '..', '.env.local')
        root_env_path = os.path.join(os.path.dirname(__file__), '..', '..', '.env')
        if os.path.exists(root_env_path):
            load_dotenv(dotenv_path=root_env_path, override=True)
        if os.path.exists(env_path):
            load_dotenv(dotenv_path=env_path, override=True)
        if os.path.exists(local_env_path):
            load_dotenv(dotenv_path=local_env_path, override=True)
        load_dotenv(override=True)

        self._log(f"\n{'='*60}")
        self._log(f"INSTRUCTION: {instruction}")

        # Tier 1: Local rules (no LLM cost)
        local_result = _local_rules(instruction, schema_summary)
        if local_result is not None:
            self._log(f"[Tier 1 - Local] -> {len(local_result)} patch(es)")
            return {"type": "PATCHES", "patches": local_result}

        self._log("[Tier 1 - Local] No match. Escalating to LLM chain...")
        compressed = _compress_schema(schema_summary)

        # Format conversation history (last 7 turns)
        history_text = ""
        if conversation_history:
            recent_turns = conversation_history[-7:]
            history_text = "\n\n=== RECENT CONVERSATION HISTORY (Last 7 Turns) ===\n"
            for i, turn in enumerate(recent_turns, 1):
                u_inst = turn.get("instruction", "")
                a_summary = turn.get("summary", "")
                history_text += f"Turn {i}: User: \"{u_inst}\" | Action: {a_summary}\n"
            history_text += "Please maintain context consistency with the conversation above.\n"

        # ── Layer 1: Scenario matching ──────────────────────────────────────────
        dynamic_system_prompt = SYSTEM_PROMPT
        scenario_match = self.scenario_engine.match_scenario(instruction, schema_summary)
        resolved_formula = None

        if scenario_match:
            resolved_formula = (
                scenario_match.get("resolved_formula")
                or scenario_match.get("formula_template", "")
            )
            # Inject guidance into system prompt (Layer 1)
            guidance = self.scenario_engine.format_scenario_prompt_guidance(scenario_match)
            dynamic_system_prompt += guidance
            self._log(
                f"[Scenario Tool] Matched: {scenario_match['scenario_id']} "
                f"({scenario_match['catalog_kpi']}) score={scenario_match['score']:.1f}"
            )
        else:
            self._log("[Scenario Tool] No predefined scenario match.")

        # ── Layer 2: Inject formula directly into user message ───────────────
        # The user message is parsed with higher attention than the system prompt,
        # so repeating the formula here significantly increases compliance.
        formula_directive = ""
        if scenario_match and resolved_formula:
            formula_directive = (
                f"\n\n=== PRE-VALIDATED FORMULA — COPY VERBATIM ===\n"
                f"Business Name  : {scenario_match['business_name']}\n"
                f"Technical Name : {scenario_match['column_name']}\n"
                f"Formula (EXACT): {resolved_formula}\n"
                f"YOU MUST place the formula above into 'formula' and 'formulaRaw' EXACTLY as shown.\n"
                f"Do NOT substitute columns. Do NOT rewrite using DebitCreditCode or any other pattern.\n"
                f"==================================================="
            )

        user_message = (
            f"User instruction: {instruction}\n\n"
            f"Schema summary (compressed):\n{json.dumps(compressed, indent=2)}"
            f"{history_text}"
            f"{formula_directive}"
        )

        last_error = None
        for idx, (provider, model, key_env) in enumerate(self.fallback_chain, start=2):
            api_key = os.environ.get(key_env, "").strip()
            if not api_key:
                self._log(f"[Tier {idx} - {provider}/{model}] SKIPPED: {key_env} not set")
                continue

            if provider == "openrouter" and not api_key.startswith("sk-or-"):
                self._log(f"[Tier {idx} - {provider}/{model}] SKIPPED: {key_env} is not an OpenRouter key (must start with sk-or-)")
                continue

            self._log(f"[Tier {idx} - {provider}/{model}] Calling...")
            try:
                raw = self._call_provider(provider, model, api_key, dynamic_system_prompt, user_message)
                self._log(f"[Tier {idx}] Raw response:\n{raw}")
                data = _parse_response(raw)
                response_type = data.get("response_type", "PATCHES")

                if response_type == "KPI_PLAN":
                    self._log(f"[Tier {idx}] -> KPI_PLAN returned")
                    kpi_plan = data.get("kpi_plan", {})

                    # ── Layer 3: Post-process — force formula even if LLM ignored directive ──
                    if scenario_match and resolved_formula:
                        kpi_plan = _enforce_scenario_formula(
                            kpi_plan,
                            scenario_match,
                            resolved_formula,
                            self._log,
                        )

                    # Providers occasionally emit template-style identifiers
                    # such as "{Material}". Datasphere HANA formulas require
                    # plain double-quoted identifiers instead.
                    kpi_plan = _normalize_hana_identifier_quotes(kpi_plan)

                    return {"type": "KPI_PLAN", "kpi_plan": kpi_plan}
                else:
                    patches = data.get("patches", [])
                    self._log(f"[Tier {idx}] -> {len(patches)} PATCHES returned")
                    return {"type": "PATCHES", "patches": patches}

            except Exception as ex:
                last_error = ex
                self._log(f"[Tier {idx} - {provider}/{model}] FAILED: {type(ex).__name__}: {ex}")
                continue  # try next provider in chain

        # All LLMs exhausted
        self._log(f"[EXHAUSTED] All providers failed. Last error: {last_error}")
        raise RuntimeError(
            "All AI providers are currently unavailable. Please try again in a moment, "
            "or use an explicit instruction "
            "(e.g. 'change business name of column X to Y').\n"
            f"Last error: {last_error}"
        )


