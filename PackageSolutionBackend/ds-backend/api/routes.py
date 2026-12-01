from fastapi import APIRouter, UploadFile, File, HTTPException, Body
from pydantic import BaseModel
import json
import base64
import httpx
from typing import List, Optional
from services.graph_engine import GraphEngine
from services.llm_agent import LLMAgent
from services.modifier import JSONModifier

router = APIRouter()

# In-memory storage for simplicity in this local-first app
import copy

class AppState:
    def __init__(self):
        self.original_json = None
        self.current_json = None
        self.original_graph = None
        self.previous_graph = None
        self.undo_stack = []
        self.redo_stack = []
        self.conversation_history = []
        self.graph_engine = GraphEngine()
        self.llm_agent = LLMAgent()
        self.modifier = JSONModifier()

app_state = AppState()

class JSONPatch(BaseModel):
    op: str
    path: str
    value: Optional[str | int | bool | dict | list] = None

class InstructionRequest(BaseModel):
    instruction: str

class KpiMeasure(BaseModel):
    technical_name: str
    business_name: str
    formula: str
    aggregation: str
    description: str

class KpiEntity(BaseModel):
    technical_name: str
    business_name: str
    entity_type: str
    based_on: str
    measures: list[KpiMeasure]
    dimensions: list[str]
    rationale: str

class KpiPlan(BaseModel):
    kpi_name: str
    entities: list[KpiEntity]
    reasoning: str

@router.post("/upload")
async def upload_file(files: List[UploadFile] = File(...)):
    # Validate files
    for file in files:
        if not file.filename.endswith('.json'):
            raise HTTPException(status_code=400, detail="Only JSON files are supported")
    
    try:
        bundled_json = {}
        
        print(f"1. Receiving {len(files)} files...")
        for file in files:
            content = await file.read()
            data = json.loads(content)
            # Merge all root keys dynamically to preserve $version, $syntax, meta,
            # businessLayerDefinitions, editorSettings, definitions, etc.
            # The FIRST file's top-level scalar/metadata keys ($version, $syntax, meta) win.
            for root_key, root_value in data.items():
                if root_key not in bundled_json:
                    bundled_json[root_key] = copy.deepcopy(root_value)
                elif isinstance(root_value, dict) and isinstance(bundled_json[root_key], dict):
                    bundled_json[root_key].update(root_value)
                elif isinstance(root_value, list) and isinstance(bundled_json[root_key], list):
                    bundled_json[root_key].extend(root_value)
                # For scalar keys ($version, $syntax etc.) already set, keep the first file's value
                
        print(f"2. Bundled and compressed JSON successfully.")
        
        print("3. Parsing original JSON...")
        app_state.original_json = copy.deepcopy(bundled_json)
        print("4. Parsing current JSON...")
        app_state.current_json = bundled_json
        
        app_state.undo_stack.clear()
        app_state.redo_stack.clear()
        app_state.conversation_history.clear()
        app_state.previous_graph = None
        app_state.original_graph = None
        
        print("5. Building Graph...")
        app_state.graph_engine.build_graph(app_state.current_json)
        app_state.original_graph = copy.deepcopy(app_state.graph_engine.graph)
        print("6. Graph Built! Getting Graph Data...")
        graph_data = app_state.graph_engine.get_graph_data()
        
        print("7. Success! Returning response...")
        return {"message": f"{len(files)} files uploaded and bundled successfully", "graph": graph_data}
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Invalid JSON file found in upload")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/instruct")
def process_instruction(req: InstructionRequest):
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No JSON file uploaded")
    
    try:
        schema_summary = app_state.graph_engine.get_schema_summary()
        result = app_state.llm_agent.generate_action(req.instruction, schema_summary, app_state.conversation_history)
        
        if result.get("type") == "KPI_PLAN":
            # Record in conversation history (last 7 turns)
            kpi_name = result.get("kpi_plan", {}).get("kpi_name", "KPI Plan")
            app_state.conversation_history.append({
                "instruction": req.instruction,
                "response_type": "KPI_PLAN",
                "summary": f"KPI Plan: {kpi_name}"
            })
            app_state.conversation_history = app_state.conversation_history[-7:]

            # Return plan for HITL review, do not modify JSON yet
            return {
                "message": "KPI Plan generated for review",
                "response_type": "KPI_PLAN",
                "kpi_plan": result.get("kpi_plan")
            }
        
        patches = result.get("patches", [])
        
        # Check for formula validation in patches before applying
        for p in patches:
            if p.get("op") == "add" and "/elements/" in p.get("path", ""):
                val = p.get("value", {})
                if isinstance(val, dict) and "@Aggregation.default" in val:
                    formula = val["@Aggregation.default"].get("#")
                    path_parts = p.get("path", "").split("/")
                    ent_id = path_parts[2] if len(path_parts) > 2 else None
                    col_name = path_parts[4] if len(path_parts) > 4 else "CALCULATED_COL"
                    col_label = val.get("@EndUserText.label", col_name)
                    
                    if formula and ent_id:
                        val_res = _validate_formula_internal(formula, ent_id)
                        if not val_res.get("valid", False):
                            # Instead of a raw 400 error, gracefully return a KPI_PLAN to force UI review
                            errors_str = " | ".join(val_res.get("errors", []))
                            kpi_plan = {
                                "kpi_name": col_label,
                                "is_error": True,
                                "reasoning": f"Validation failed: {errors_str}",
                                "entities": []
                            }
                            return {
                                "message": "Formula validation failed. Redirecting to review panel.",
                                "response_type": "KPI_PLAN",
                                "kpi_plan": kpi_plan
                            }
        
        # Save to undo stack and apply patches
        app_state.undo_stack.append(copy.deepcopy(app_state.current_json))
        app_state.redo_stack.clear()
        app_state.previous_graph = copy.deepcopy(app_state.graph_engine.graph)
        
        updated_json = app_state.modifier.apply_patches(app_state.current_json, patches)
        app_state.current_json = updated_json
        
        # Record in conversation history (last 7 turns)
        app_state.conversation_history.append({
            "instruction": req.instruction,
            "response_type": "PATCHES",
            "summary": f"{len(patches)} patch(es) applied"
        })
        app_state.conversation_history = app_state.conversation_history[-7:]

        # Rebuild DAG
        app_state.graph_engine.build_graph(updated_json)
        graph_data = app_state.graph_engine.get_graph_data(app_state.original_graph)
        
        return {
            "message": "Instruction applied successfully",
            "response_type": "PATCHES",
            "patches": patches,
            "graph": graph_data
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/kpi-apply")
def apply_kpi_plan(plan: KpiPlan):
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No JSON file uploaded")
    
    try:
        patches = []
        for entity in plan.entities:
            # The user explicitly wants calculated fields added to the existing entity, 
            # NOT a new broken Analytical Model that Datasphere rejects.
            ent_id = entity.based_on
            
            # Add Measures (Calculated Fields) to the existing entity
            for meas in entity.measures:
                col = meas.technical_name
                label = meas.business_name
                formula = meas.formula
                
                # Use the helper function to generate the 3 KPI patches
                kpi_patches = app_state.modifier.generate_kpi_patches(ent_id, col, label, formula)
                patches.extend(kpi_patches)

        # Apply generated patches
        app_state.undo_stack.append(copy.deepcopy(app_state.current_json))
        app_state.redo_stack.clear()
        app_state.previous_graph = copy.deepcopy(app_state.graph_engine.graph)
        
        updated_json = app_state.modifier.apply_patches(app_state.current_json, patches)
        app_state.current_json = updated_json
        
        # Rebuild Graph
        app_state.graph_engine.build_graph(updated_json)
        graph_data = app_state.graph_engine.get_graph_data(app_state.original_graph)
        
        return {
            "message": "KPI Plan applied successfully",
            "patches": patches,
            "graph": graph_data
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/export")
async def export_json():
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No JSON file available for export")
    return app_state.current_json

@router.get("/state")
async def get_state():
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No JSON file available")
    return {
        "original_json": app_state.original_json,
        "current_json": app_state.current_json
    }

@router.post("/undo")
async def undo_action():
    if not app_state.undo_stack:
        raise HTTPException(status_code=400, detail="Nothing to undo")
    
    app_state.redo_stack.append(copy.deepcopy(app_state.current_json))
    app_state.previous_graph = copy.deepcopy(app_state.graph_engine.graph)
    app_state.current_json = app_state.undo_stack.pop()
    
    app_state.graph_engine.build_graph(app_state.current_json)
    graph_data = app_state.graph_engine.get_graph_data(app_state.original_graph)
    
    return {"message": "Undo successful", "graph": graph_data}

@router.post("/redo")
async def redo_action():
    if not app_state.redo_stack:
        raise HTTPException(status_code=400, detail="Nothing to redo")
    
    app_state.undo_stack.append(copy.deepcopy(app_state.current_json))
    app_state.previous_graph = copy.deepcopy(app_state.graph_engine.graph)
    app_state.current_json = app_state.redo_stack.pop()
    
    app_state.graph_engine.build_graph(app_state.current_json)
    graph_data = app_state.graph_engine.get_graph_data(app_state.original_graph)
    
    return {"message": "Redo successful", "graph": graph_data}

@router.get("/conversation-history")
def get_conversation_history():
    return {"history": app_state.conversation_history}

@router.delete("/conversation-history")
def clear_conversation_history():
    app_state.conversation_history.clear()
    return {"message": "Conversation history cleared"}


# ─────────────────────────────────────────────────────────────────────────────
# Formula Validation
# ─────────────────────────────────────────────────────────────────────────────

import re as _re

# ── Graphical View Constraint Checker ─────────────────────────────────────────

def _check_graphical_view_constraints(formula: str) -> dict:
    """
    Scan a HANA SQL formula for operations that CANNOT be executed in a
    SAP Datasphere Graphical View.  Returns:
        { "graphical_compatible": bool, "violations": [str] }
    """
    upper = formula.upper()
    violations = []

    # Window Functions — OVER( with optional PARTITION BY / ORDER BY
    if _re.search(r'\bOVER\s*\(', upper):
        # Extract the specific window function name if possible
        wf_match = _re.search(
            r'\b(ROW_NUMBER|RANK|DENSE_RANK|NTILE|LEAD|LAG|SUM|AVG|COUNT|MIN|MAX)\s*\([^)]*\)\s*OVER\s*\(',
            upper,
        )
        fn_name = wf_match.group(1) if wf_match else 'OVER(...)'
        violations.append(
            f"Window Function: {fn_name}(...) OVER(...) is not supported in Graphical View."
        )

    # Subqueries — SELECT ... FROM nested inside formula
    if _re.search(r'\(\s*SELECT\b', upper):
        violations.append(
            "Subquery: Nested SELECT statement detected. Graphical View does not support subqueries."
        )

    # CTEs — WITH ... AS (
    if _re.search(r'\bWITH\b\s+\w+\s+AS\s*\(', upper):
        violations.append(
            "CTE (Common Table Expression): WITH ... AS (...) is not supported in Graphical View."
        )

    # HAVING clause
    if _re.search(r'\bHAVING\b', upper):
        violations.append(
            "HAVING clause detected. Graphical View does not support HAVING."
        )

    # GROUP BY clause
    if _re.search(r'\bGROUP\s+BY\b', upper):
        violations.append(
            "GROUP BY clause detected. Graphical View does not support GROUP BY in formulas."
        )

    # JOINs
    if _re.search(r'\b(INNER\s+JOIN|LEFT\s+(OUTER\s+)?JOIN|RIGHT\s+(OUTER\s+)?JOIN|CROSS\s+JOIN|FULL\s+(OUTER\s+)?JOIN)\b', upper):
        violations.append(
            "JOIN detected. Graphical View does not support JOIN operations in calculated columns."
        )

    # UNION / INTERSECT / EXCEPT
    if _re.search(r'\b(UNION(\s+ALL)?|INTERSECT|EXCEPT)\b', upper):
        violations.append(
            "Set operation (UNION/INTERSECT/EXCEPT) detected. Not supported in Graphical View."
        )

    return {
        "graphical_compatible": len(violations) == 0,
        "violations": violations,
    }


class FormulaValidationRequest(BaseModel):
    formula: str
    entity_id: Optional[str] = None

@router.post("/validate-formula")
def validate_formula(req: FormulaValidationRequest):
    return _validate_formula_internal(req.formula, req.entity_id)

def _validate_formula_internal(formula_str: str, entity_id: str = None) -> dict:
    """
    Lightweight structural validation of a HANA SQL formula.
    Does NOT require a live DB connection — checks syntax patterns only.
    Returns: { valid: bool, errors: list[str], warnings: list[str], normalized: str }
    """
    formula = formula_str.strip()
    errors = []
    warnings = []

    if not formula:
        return {"valid": False, "errors": ["Formula is empty."], "warnings": [], "normalized": ""}

    # 1. Balanced parentheses
    depth = 0
    for ch in formula:
        if ch == '(': depth += 1
        elif ch == ')': depth -= 1
        if depth < 0:
            errors.append("Unmatched closing parenthesis ')'.")
            break
    if depth > 0:
        errors.append(f"Unclosed parenthesis — {depth} '(' not closed.")

    # 2. Column names should be double-quoted in HANA SQL
    unquoted = _re.findall(r'(?<!["\w])[A-Z][A-Z0-9_]{2,}(?!["\w(])', formula)
    hana_keywords = {
        'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'NULL', 'AND', 'OR', 'NOT',
        'SUM', 'AVG', 'MIN', 'MAX', 'COUNT', 'DISTINCT', 'SELECT', 'FROM',
        'WHERE', 'GROUP', 'BY', 'HAVING', 'INNER', 'LEFT', 'JOIN', 'ON',
        'OVER', 'PARTITION', 'ORDER', 'ASC', 'DESC', 'ROW_NUMBER', 'RANK',
        'DENSE_RANK', 'NTILE', 'LEAD', 'LAG', 'FIRST_VALUE', 'LAST_VALUE',
        'NULLIF', 'COALESCE', 'ABS', 'CAST', 'CONVERT', 'SUBSTRING', 'LENGTH',
        'TRIM', 'ROUND', 'FLOOR', 'CEIL', 'POWER', 'SQRT', 'EXP', 'MOD',
        'TO_VARCHAR', 'TO_INTEGER', 'TO_DATE', 'CURRENT_DATE', 'CURRENT_TIME',
        'CURRENT_TIMESTAMP', 'ADD_DAYS', 'DAYS_BETWEEN', 'UNION', 'ALL',
        'INTERSECT', 'EXCEPT', 'WITH', 'AS'
    }
    unquoted_cols = [w for w in unquoted if w not in hana_keywords]
    if unquoted_cols:
        warnings.append(
            f"These identifiers look like column names but are not double-quoted (HANA requires double quotes): "
            f"{', '.join(set(unquoted_cols))}. "
            f'Example fix: "COLUMN_NAME" instead of COLUMN_NAME'
        )

    # 2.5 Check for consecutive identifiers without operators
    if _re.search(r'"\s+"', formula):
        errors.append("Invalid syntax: Consecutive column names must be separated by an operator (e.g., +, -, *, /).")

    # 3. Division-by-zero check
    if '/' in formula and 'CASE WHEN' not in formula.upper():
        warnings.append(
            "Formula contains division but no CASE WHEN guard. "
            "Consider: \"NUM\" / CASE WHEN \"DEN\" = 0 THEN NULL ELSE \"DEN\" END"
        )

    # 4. Validate entity exists in loaded schema (if entity_id provided)
    if entity_id and app_state.current_json:
        defs = app_state.current_json.get('definitions', {})
        bld  = app_state.current_json.get('businessLayerDefinitions', {})
        
        ent_def = defs.get(entity_id)
        ent_bld = bld.get(entity_id)
        
        if not ent_def and not ent_bld:
            errors.append(
                f"Entity '{entity_id}' does not exist in the currently loaded JSON. "
                f"Available entities: {', '.join(list(defs.keys())[:5])}..."
            )
        else:
            # Check if double-quoted columns actually exist in the entity's schema
            quoted_cols = _re.findall(r'"([^"]+)"', formula)
            valid_cols = set()
            
            if ent_def and 'elements' in ent_def:
                valid_cols.update(ent_def['elements'].keys())
            if ent_bld:
                if 'attributes' in ent_bld:
                    valid_cols.update(ent_bld['attributes'].keys())
                if 'measures' in ent_bld:
                    valid_cols.update(ent_bld['measures'].keys())
                    
            for col in quoted_cols:
                if col not in valid_cols:
                    errors.append(f"Column \"{col}\" does not exist in entity '{entity_id}'. Available: {', '.join(list(valid_cols)[:10])}...")


    normalized = formula  # could later auto-format SQL here

    # Graphical View constraint check
    gv_result = _check_graphical_view_constraints(formula)

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "normalized": normalized,
        "graphical_compatible": gv_result["graphical_compatible"],
        "graphical_violations": gv_result["violations"],
    }


# ─────────────────────────────────────────────────────────────────────────────
# GitHub Export
# ─────────────────────────────────────────────────────────────────────────────

class DsPushGithubRequest(BaseModel):
    target_repo_url: str
    target_token: str
    original_filename: str
    project_name: str

def _source_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }

async def _list_target_folder(
    client: httpx.AsyncClient,
    owner: str, repo: str, folder_path: str, token: str
) -> list:
    url = f"https://api.github.com/repos/{owner}/{repo}/contents/{folder_path}"
    r = await client.get(url, headers=_source_headers(token))
    if r.status_code == 404:
        return []
    r.raise_for_status()
    data = r.json()
    return data if isinstance(data, list) else []

def _resolve_target_filename(existing_names: set, filename: str) -> str:
    if filename not in existing_names:
        return filename
    stem, _, ext = filename.rpartition(".")
    if not stem:
        stem, ext = filename, ""
    counter = 1
    while True:
        candidate = f"{stem}({counter}).{ext}" if ext else f"{stem}({counter})"
        if candidate not in existing_names:
            return candidate
        counter += 1

async def _push_file(
    client: httpx.AsyncClient,
    owner: str, repo: str, path: str,
    content_bytes: bytes, token: str,
    commit_message: str = "chore: add Datasphere JSON export"
) -> None:
    payload = {
        "message": commit_message,
        "content": base64.b64encode(content_bytes).decode(),
    }
    url = f"https://api.github.com/repos/{owner}/{repo}/contents/{path}"
    r = await client.put(url, json=payload, headers=_source_headers(token))
    if not r.is_success:
        detail = r.json().get("message", r.text) if r.content else r.text
        raise HTTPException(status_code=r.status_code, detail=f"GitHub push failed for '{path}': {detail}")

@router.post("/export-to-github")
async def export_to_github(req: DsPushGithubRequest):
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No JSON file available for export")
    
    target_url = req.target_repo_url.strip().rstrip("/")
    if target_url.endswith(".git"):
        target_url = target_url[:-4]
    
    target_token = req.target_token.strip()
    if not target_url or not target_token:
        raise HTTPException(status_code=400, detail="target_repo_url and target_token are required.")

    parts = target_url.split("/")
    if len(parts) < 2:
        raise HTTPException(status_code=400, detail="Invalid target_repo_url format.")
    t_owner, t_repo = parts[-2], parts[-1]

    # Convert in-memory json to string
    json_str = json.dumps(app_state.current_json, indent=2)
    content_bytes = json_str.encode("utf-8")

    # Target folder logic
    target_folder = req.project_name.strip()
    if not target_folder:
        target_folder = "DatasphereAgent-Updations"
    
    # Filename resolution
    original = req.original_filename
    if original.lower().endswith(".json"):
        stem = original[:-5]
        base_export_name = f"{stem}_updated.json"
    else:
        base_export_name = f"{original}_updated.json"
        
    async with httpx.AsyncClient(timeout=60) as client:
        # Get existing files
        existing_items = await _list_target_folder(client, t_owner, t_repo, target_folder, target_token)
        existing_names = {item["name"] for item in existing_items if item.get("type") == "file"}

        resolved_name = _resolve_target_filename(existing_names, base_export_name)
        target_path = f"{target_folder}/{resolved_name}"

        # Push to github
        await _push_file(
            client, t_owner, t_repo, target_path,
            content_bytes, target_token,
            commit_message=f"chore: export Datasphere JSON as {resolved_name}"
        )

    return {"message": "Success", "pushed_file": target_path}
