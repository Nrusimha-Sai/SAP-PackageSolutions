import os
import json
import re
import logging
from typing import Optional, Dict, Any, Tuple

logger = logging.getLogger(__name__)

class KpiScenarioEngine:
    """
    Knowledge Retrieval Tool for SAP Datasphere Calculated Columns.
    Matches user prompt against the 9 predefined KPI scenarios, links them
    to the Business Metrics Catalog, maps placeholders to runtime schema columns,
    and returns a compact, token-optimized reference guidance for the LLM.
    """

    def __init__(self, scenarios_path: Optional[str] = None):
        if scenarios_path is None:
            scenarios_path = os.path.join(os.path.dirname(__file__), '..', 'scenarios.json')
        self.scenarios_path = scenarios_path
        self.scenarios = self._load_scenarios()

    def _load_scenarios(self) -> Dict[str, Any]:
        if not os.path.exists(self.scenarios_path):
            logger.warning(f"Scenarios file not found at {self.scenarios_path}")
            return {}
        try:
            with open(self.scenarios_path, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception as e:
            logger.error(f"Failed to load scenarios from {self.scenarios_path}: {e}")
            return {}

    def _find_target_entity_columns(self, schema_summary: dict) -> Tuple[Optional[str], list[str]]:
        """Find the preferred Analytical Model or Fact entity and its available column names."""
        if not schema_summary:
            return None, []

        target_eid = None
        # Priority 1: Analytical Model
        for eid, edata in schema_summary.items():
            if "Analytical Model" in edata.get("type", ""):
                target_eid = eid
                break

        # Priority 2: Fact or Graphical
        if not target_eid:
            for eid, edata in schema_summary.items():
                t = edata.get("type", "")
                if "Fact" in t or "Graphical" in t:
                    target_eid = eid
                    break

        if not target_eid:
            target_eid = next(iter(schema_summary.keys()))

        entity_data = schema_summary.get(target_eid, {})
        elements = entity_data.get("elements", [])
        return target_eid, elements

    def _find_matching_column(self, placeholder: str, available_cols: list[str]) -> Optional[str]:
        """Maps placeholder pattern (e.g. SPEND*, SupplierInvoiceItemAmount) to runtime column."""
        if not available_cols:
            return None

        # Clean placeholder
        p_clean = placeholder.strip("{}*\"'")
        p_lower = p_clean.lower()

        # 1. Exact match (case sensitive)
        if p_clean in available_cols:
            return p_clean

        # 2. Case-insensitive exact match
        for col in available_cols:
            if col.lower() == p_lower:
                return col

        # 3. Wildcard or prefix matching (e.g. SPEND*)
        if "*" in placeholder or "spend" in p_lower:
            for col in available_cols:
                col_l = col.lower()
                if "spend" in col_l or "amount" in col_l or "netwr" in col_l:
                    return col

        # 4. Semantic synonyms
        synonyms = {
            # --- Existing fields ---
            "supplierinvoiceitemamount": ["supplierinvoiceitemamount", "invoiceamount", "itemamount", "amount", "netamount", "spend", "dmbtr", "wrbtr"],
            "amountinglobalcurrency": ["amountinglobalcurrency", "amount", "globalcurrencyamount", "balance", "openamount", "netamount", "dmbtr"],
            "ageing_bucket": ["ageing_bucket", "ageingbucket", "bucket", "ageing", "aging_bucket", "agingbucket"],
            "material group": ["material group", "materialgroup", "matkl", "material_group", "matgroup", "category"],
            "sddocumentcategory": ["sddocumentcategory", "documentcategory", "doc_cat", "sddoccat", "vbtyp"],
            "netamount": ["netamount", "net_amount", "amount", "netwr", "salesamount"],
            "otif": ["otif", "ontimeinfull", "ontime_infull", "delivery_rate", "ontimerate"],
            "totalorders": ["totalorders", "total_orders", "ordercount", "orders", "order_count"],
            "avg_pricingscore": ["avg_pricingscore", "pricingscore", "pricing_score", "vendor_score", "pricescore"],
            # --- Trial Balance (ZFI_AM_TrialBalance) ---
            "debitamount": ["debitamount", "debit_amount", "hsl", "debit", "hslvt"],
            "creditamount": ["creditamount", "credit_amount", "credit", "ksl"],
            "debitamountinglobalcrcy": ["debitamountinglobalcrcy", "debitamountinglobalcurrency", "debit_global", "debitglobal", "hslg"],
            "creditamountinglobalcry": ["creditamountinglobalcry", "creditamountinglobalcurrency", "credit_global", "creditglobal", "kslg"],
            # --- AR Ageing (ZSA_AM_AR_AGEING_09) ---
            "days_overdue": ["days_overdue", "daysoverdue", "overdue_days", "overduedays", "ageing_days", "ageingdays", "daysdue"],
            # --- AP Currency (ZPU_FV_AP_AM) ---
            "global_currency_total": ["global_currency_total", "globalcurrencytotal", "global_total", "globaltotal", "hsl_total", "totalinglobalcurrency"],
            "co_code_currency_total": ["co_code_currency_total", "cocodecurrencytotal", "local_currency_total", "company_code_total", "dmbtr_total", "totalincompanycode"],
            # --- Procurement (PURCHASE_KPI_1347) ---
            "spend": ["spend", "netspend", "total_spend", "totalspend", "purchaseamount", "procurementspend", "invoiceamount", "netwr", "wrbtr", "dmbtr"],
            # --- SO Processing Time (ZSA_AM_SO_PROCESSING_TIME) ---
            "processingdays": ["processingdays", "processing_days", "so_processing_days", "orderprocessingdays", "leadtime", "lead_time", "cycledays"],
            # --- Inventory (Z_I_AM_FastSlow) ---
            "days_since_last_movement": ["days_since_last_movement", "daysincelastmovement", "last_movement_days", "inventory_age", "inventoryage", "dormant_days", "daysincelastissue"],
            # --- Financial Performance (ZFI_AM_BalanceSheet / ZFI_AM_HIERARCHY_NET) ---
            "ytd_current_year": ["ytd_current_year", "ytdcurrentyear", "current_ytd", "currentytd", "ytd_balance", "ytdbalance", "current_year_ytd"],
            "previous_year_ytd": ["previous_year_ytd", "previousyearytd", "prior_ytd", "prioryearytd", "last_year_ytd", "lastyearytd", "prior_year_balance"],
            "mtd_current_year": ["mtd_current_year", "mtdcurrentyear", "current_mtd", "currentmtd", "mtd_balance", "mtdbalance"],
            "previous_year_mtd": ["previous_year_mtd", "previousyearmtd", "prior_mtd", "prioryearmtd", "last_year_mtd", "lastyearmtd"],
            "completed_current_ytd": ["completed_current_ytd", "completedcurrentytd", "ytd_completed", "completedytd", "achieved_ytd", "achievedytd"],
            "variance": ["variance", "variance_amount", "ytd_variance", "ytdvariance", "net_variance", "financial_variance"],
            "variance_percentage": ["variance_percentage", "variancepercentage", "variance_pct", "variancepct", "pct_variance", "var_pct", "variance%"],
        }

        search_keys = synonyms.get(p_lower, [p_lower])
        for target_keyword in search_keys:
            for col in available_cols:
                if target_keyword in col.lower().replace("_", "").replace(" ", ""):
                    return col

        return None

    def match_scenario(self, instruction: str, schema_summary: dict) -> Optional[Dict[str, Any]]:
        """
        Calculates relevance score of user instruction against each scenario.
        Returns top match if score exceeds threshold.
        """
        if not self.scenarios or not instruction:
            return None

        inst_lower = instruction.lower().strip()
        best_match = None
        best_score = 0.0

        for sc_id, sc in self.scenarios.items():
            score = 0.0
            # Check ID exact match
            if sc_id.replace("_", " ") in inst_lower:
                score += 5.0

            # Check Business Name match
            bname = sc.get("business_name", "").lower()
            if bname in inst_lower:
                score += 5.0
            else:
                # Partial token overlap
                b_words = [w for w in bname.split() if len(w) > 3]
                if b_words:
                    overlap = sum(1 for w in b_words if w in inst_lower)
                    score += (overlap / len(b_words)) * 3.0

            # Check Keywords
            for kw in sc.get("keywords", []):
                kw_l = kw.lower()
                if kw_l in inst_lower:
                    score += 4.0
                elif any(word in inst_lower for word in kw_l.split() if len(word) > 3):
                    score += 1.0

            # Check Required Fields mentioned
            for rf in sc.get("required_source_fields", []):
                rf_clean = rf.strip("{}*\"'").lower()
                if rf_clean in inst_lower:
                    score += 2.0

            if score > best_score:
                best_score = score
                best_match = (sc_id, sc)

        # Minimum score threshold to qualify as a scenario match
        if not best_match or best_score < 2.5:
            return None

        matched_id, matched_sc = best_match
        target_eid, available_cols = self._find_target_entity_columns(schema_summary)

        # Map template placeholders to runtime schema columns
        resolved_formula = matched_sc.get("formula_template", "")
        formula_exact = matched_sc.get("formula_exact", "")
        field_mapping = {}
        for req_field in matched_sc.get("required_source_fields", []):
            matched_col = self._find_matching_column(req_field, available_cols)
            if matched_col:
                field_mapping[req_field] = matched_col
                # Replace all variations of the placeholder in the template:
                # Original form e.g. {SPEND*}, {Material group}
                clean_field = req_field.strip("{}\"'")
                clean_no_star = clean_field.rstrip("*").strip()
                
                # 1. Replace the EXACT original placeholder: {SPEND*}, {Material group}, etc.
                resolved_formula = resolved_formula.replace(f"{{{req_field}}}", matched_col)
                # 2. Replace the cleaned version (no * or extra chars): {SPEND}, {Material}
                resolved_formula = resolved_formula.replace(f"{{{clean_no_star}}}", matched_col)
                resolved_formula = resolved_formula.replace(f"{{{clean_field}}}", matched_col)
                # 3. Replace literal quoted placeholder if it appears: "{SPEND*}", "{Material group}"
                resolved_formula = resolved_formula.replace(f'"{{{req_field}}}"', f'"{matched_col}"')
                resolved_formula = resolved_formula.replace(f'"{{{clean_field}}}"', f'"{matched_col}"')
                resolved_formula = resolved_formula.replace(f'"{{{clean_no_star}}}"', f'"{matched_col}"')
                
                # 4. Handle exact names (case-insensitive) in both formulas
                # e.g., if "Closing_Stock" is used without braces, replace with "closing_stock"
                pattern = re.compile(f'"{re.escape(clean_no_star)}"', re.IGNORECASE)
                resolved_formula = pattern.sub(f'"{matched_col}"', resolved_formula)
                if formula_exact:
                    formula_exact = pattern.sub(f'"{matched_col}"', formula_exact)

        # Decide final formula based on whether schema mapping found all required fields
        if len(field_mapping) == len(matched_sc.get("required_source_fields", [])):
            final_formula = resolved_formula
        else:
            final_formula = formula_exact or resolved_formula

        return {
            "scenario_id": matched_id,
            "business_name": matched_sc.get("business_name"),
            "column_name": matched_sc.get("column_name"),
            "catalog_kpi": matched_sc.get("catalog_kpi"),
            "line_of_business": matched_sc.get("line_of_business"),
            "description": matched_sc.get("description"),
            "business_rules": matched_sc.get("business_rules"),
            "formula_template": matched_sc.get("formula_template"),
            "formula_exact": formula_exact,
            "target_entity": target_eid,
            "field_mapping": field_mapping,
            "resolved_formula": final_formula,
            "score": best_score
        }

    def format_scenario_prompt_guidance(self, match: Optional[Dict[str, Any]]) -> str:
        """
        Formats a mandatory formula directive block for the LLM.
        The resolved formula from the knowledge base is authoritative — the LLM
        must use it verbatim and must NOT substitute its own formula.
        """
        if not match:
            return ""

        resolved = match.get("resolved_formula", "") or match.get("formula_template", "")
        field_mapping = match.get('field_mapping', {})
        fields_used = ', '.join(f'"{v}"' for v in field_mapping.values()) if field_mapping else 'See schema'

        lines = [
            "\n=== MATCHED KPI SCENARIO — FORMULA IS MANDATORY (Do NOT change it) ===",
            f"Scenario: {match['business_name']} [Catalog KPI: {match['catalog_kpi']} | LoB: {match['line_of_business']}]",
            f"What this KPI measures: {match['description']}",
            f"Business Rules: {match['business_rules']}",
            f"Recommended Column Technical Name: \"{match['column_name']}\"",
            f"Source Fields Mapped from Schema: {fields_used}",
            f"MANDATORY FORMULA (use this EXACTLY as-is):",
            f"  {resolved}",
            (
                "CRITICAL INSTRUCTION: The formula above has been pre-validated against this SAP view. "
                "You MUST copy it into the 'formula' and 'formulaRaw' fields exactly as written above. "
                "Do NOT rewrite it, do NOT apply your own SAP accounting logic, do NOT use DebitCreditCode or "
                "any other columns not shown in the formula. "
                "Only replace column names if a required field is missing from the schema and a direct synonym is available. "
                "Always double-quote all column names in the final formula."
            ),
        ]
        return "\n".join(lines)
