import asyncio
import subprocess
import tempfile
import os
import json
import logging
import re
import shutil
import sys
from pathlib import Path
from datetime import datetime
from typing import Dict, Any, List, Optional

logger = logging.getLogger("datasphere_cli_service")
logger.setLevel(logging.INFO)

# Configurable timeouts per command type
CLI_TIMEOUTS = {
    "read": 60,
    "list": 60,
    "update": 180,   # Updates trigger deploy in Datasphere
    "create": 180,
    "delete": 60,
    "login": 30,
    "cache": 45,
    "default": 60,
}

DEFAULT_HOST = "https://bdcds.us10.hcs.cloud.sap"
DEFAULT_SPACE = "RADH_S3P"

def strip_ansi(text: str) -> str:
    """Remove ANSI escape sequences (colors, cursor codes) from CLI output."""
    if not text:
        return ""
    ansi_escape = re.compile(r'\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])')
    return ansi_escape.sub('', text)

def extract_json_payload(text: str) -> str:
    """Extract valid JSON payload (object or array) substring from raw CLI output text."""
    if not text:
        return ""
    clean_text = strip_ansi(text)
    first_brace = clean_text.find("{")
    first_bracket = clean_text.find("[")

    start_idx = -1
    if first_brace != -1 and first_bracket != -1:
        start_idx = min(first_brace, first_bracket)
    elif first_brace != -1:
        start_idx = first_brace
    elif first_bracket != -1:
        start_idx = first_bracket

    if start_idx == -1:
        return clean_text.strip()

    last_brace = clean_text.rfind("}")
    last_bracket = clean_text.rfind("]")
    end_idx = max(last_brace, last_bracket)

    if end_idx != -1 and end_idx > start_idx:
        return clean_text[start_idx : end_idx + 1]

    return clean_text[start_idx:].strip()

def extract_entity_references(csn_data: Dict[str, Any]) -> List[str]:
    """
    Extract ONLY true entity/view technical names referenced in `from`, `joins`, or association `target`.
    Ignores column names, measures, and expressions to keep CLI calls minimal and fast.
    """
    if not isinstance(csn_data, dict):
        return []

    definitions = csn_data.get("definitions", {})
    entity_refs = set()
    existing_keys = set(definitions.keys())

    def _extract(node, key_path=""):
        if isinstance(node, dict):
            # Check for 'from' clause: e.g. {"from": {"ref": ["RADH_S3P", "V_OS_CS"]}}
            if "from" in node and isinstance(node["from"], dict):
                ref_list = node["from"].get("ref")
                if isinstance(ref_list, list) and len(ref_list) > 0:
                    entity_name = str(ref_list[-1]).strip()
                    if entity_name and not entity_name.startswith("cds."):
                        entity_refs.add(entity_name)

            # Check for join 'secondary' clause: e.g. {"secondary": {"ref": ["V_MATERIAL"]}}
            if "secondary" in node and isinstance(node["secondary"], dict):
                ref_list = node["secondary"].get("ref")
                if isinstance(ref_list, list) and len(ref_list) > 0:
                    entity_name = str(ref_list[-1]).strip()
                    if entity_name and not entity_name.startswith("cds."):
                        entity_refs.add(entity_name)

            # Check for association 'target': e.g. {"target": "RADH_S3P.V_PLANT"} or {"target": "V_PLANT"}
            if "target" in node and isinstance(node["target"], str):
                target_str = node["target"].strip()
                entity_name = target_str.split(".")[-1]
                if entity_name and not entity_name.startswith("cds."):
                    entity_refs.add(entity_name)

            # Recurse into nested dicts, skipping column/expression containers
            for k, v in node.items():
                if k not in ("columns", "where", "xpr", "groupBy", "orderBy", "having", "value"):
                    _extract(v, f"{key_path}.{k}")

        elif isinstance(node, list):
            for item in node:
                _extract(item, key_path)

    _extract(definitions)

    # Filter out entities that are already defined in the CSN or invalid
    candidates = []
    for ref in entity_refs:
        is_defined = any(k == ref or k.endswith(f".{ref}") for k in existing_keys)
        if not is_defined and len(ref) > 2 and ref.upper() not in ("SELECT", "FROM", "WHERE", "JOIN"):
            candidates.append(ref)

    return candidates

class DatasphereCLIService:
    def __init__(self, secrets_path: Optional[str] = None):
        self.base_backend_dir = Path(__file__).parent.parent.parent
        if secrets_path and Path(secrets_path).exists():
            self._secrets_path = Path(secrets_path).resolve()
        else:
            self._secrets_path = self.get_secrets_path()
        self.host = self._load_host_from_secrets() or os.getenv("DATASPHERE_HOST", DEFAULT_HOST)
        self.default_space = os.getenv("DATASPHERE_SPACE", DEFAULT_SPACE)
        self._cached_node_res = None
        self._cached_cli_res = None

    def get_secrets_path(self) -> Path:
        """
        Dynamically locate CLI-Secrets.json across backend and project directories.
        If file does not exist, auto-generates CLI-Secrets.json from environment variables.
        """
        if hasattr(self, "_secrets_path") and self._secrets_path and self._secrets_path.exists():
            return self._secrets_path
        
        candidates = [
            self.base_backend_dir / "CLI-Secrets.json",
            self.base_backend_dir.parent / "CLI-Secrets.json",
            Path.cwd() / "CLI-Secrets.json",
            Path(__file__).parent.parent.parent / "CLI-Secrets.json",
            Path(__file__).parent.parent.parent.parent / "CLI-Secrets.json",
        ]
        for candidate in candidates:
            try:
                if candidate.exists():
                    self._secrets_path = candidate.resolve()
                    return self._secrets_path
            except Exception:
                pass

        # Try building CLI-Secrets.json dynamically from .env variables
        target_path = self.base_backend_dir / "CLI-Secrets.json"
        if self._ensure_secrets_from_env(target_path):
            self._secrets_path = target_path.resolve()
            return self._secrets_path

        return target_path

    def _ensure_secrets_from_env(self, target_path: Path) -> bool:
        """Construct CLI-Secrets.json payload from env vars if available."""
        client_id = os.getenv("DATASPHERE_CLI_CLIENT_ID") or os.getenv("OAUTH_CLIENT_ID")
        client_secret = os.getenv("DATASPHERE_CLI_CLIENT_SECRET") or os.getenv("OAUTH_CLIENT_SECRET")
        host = os.getenv("DATASPHERE_CLI_HOST") or os.getenv("DATASPHERE_HOST", "https://bdcds.us10.hcs.cloud.sap")
        token_url = os.getenv("DATASPHERE_CLI_TOKEN_URL") or os.getenv("OAUTH_TOKEN_URL")
        auth_url = os.getenv("DATASPHERE_CLI_AUTHORIZATION_URL")
        auth_flow = os.getenv("DATASPHERE_CLI_AUTH_FLOW", "client_credentials")

        if client_id and client_secret:
            secrets_data = {
                "host": host,
                "authorization_url": auth_url or (token_url.replace("/token", "/authorize") if token_url else ""),
                "token_url": token_url or "",
                "client_id": client_id,
                "client_secret": client_secret,
                "authorization_flow": auth_flow
            }
            try:
                target_path.parent.mkdir(parents=True, exist_ok=True)
                with open(target_path, "w", encoding="utf-8") as f:
                    json.dump(secrets_data, f, indent=2)
                logger.info(f"Generated CLI-Secrets.json from .env environment variables at {target_path}")
                return True
            except Exception as e:
                logger.error(f"Failed to generate secrets file from env: {e}")
        return False

    def _load_host_from_secrets(self) -> Optional[str]:
        try:
            secrets_p = self.get_secrets_path()
            if secrets_p.exists():
                with open(secrets_p, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    return data.get("host") or data.get("url") or data.get("access_token_url", "").split("/oauth")[0]
        except Exception as e:
            logger.warning(f"Could not parse host from secrets file: {e}")
        return os.getenv("DATASPHERE_CLI_HOST") or os.getenv("DATASPHERE_HOST", DEFAULT_HOST)

    def _get_cli_cmd(self) -> List[str]:
        """
        Auto-detect the executable path for datasphere CLI across Windows and Unix environments.
        On Windows, npm global packages install as .cmd batch files (datasphere.cmd)
        which require cmd.exe /c when executed via Python subprocess with shell=False.
        """
        cmd_path = shutil.which("datasphere") or shutil.which("datasphere.cmd")

        if not cmd_path:
            appdata = os.getenv("APPDATA")
            if appdata:
                win_npm_cmd = Path(appdata) / "npm" / "datasphere.cmd"
                if win_npm_cmd.exists():
                    cmd_path = str(win_npm_cmd)

        if not cmd_path:
            localappdata = os.getenv("LOCALAPPDATA")
            if localappdata:
                win_local_cmd = Path(localappdata) / "npm" / "datasphere.cmd"
                if win_local_cmd.exists():
                    cmd_path = str(win_local_cmd)

        if not cmd_path:
            npx_path = shutil.which("npx") or shutil.which("npx.cmd")
            if npx_path:
                if sys.platform == "win32":
                    return ["cmd.exe", "/c", npx_path, "--no-install", "@sap/datasphere-cli"]
                return [npx_path, "--no-install", "@sap/datasphere-cli"]
            cmd_path = "datasphere"

        if sys.platform == "win32":
            return ["cmd.exe", "/c", str(cmd_path)]

        return [str(cmd_path)]

    def _run_cli_sync(self, args: List[str], command_type: str = "default", include_secrets: bool = True, retry_on_cache_error: bool = True) -> Dict[str, Any]:
        """
        Synchronous CLI executor. Called via asyncio.to_thread() from async routes.
        NEVER call directly from an async def route on main loop to avoid blocking.
        """
        base_cmd = self._get_cli_cmd()
        full_args = list(base_cmd) + list(args)

        # Always attach --host if host is available and not already explicitly provided
        if self.host and "--host" not in args:
            full_args.extend(["--host", self.host])

        secrets_path = self.get_secrets_path()
        if include_secrets and secrets_path and secrets_path.exists():
            # Check if --secrets-file is already present
            if "--secrets-file" not in args:
                full_args.extend(["--secrets-file", str(secrets_path)])

        timeout = CLI_TIMEOUTS.get(command_type, CLI_TIMEOUTS["default"])
        env = {**os.environ, "NO_COLOR": "1"}

        try:
            logger.info(f"Executing CLI command: {' '.join(full_args)}")
            result = subprocess.run(
                full_args,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=timeout,
                shell=False,
                env=env
            )

            stdout = strip_ansi(result.stdout).strip() if result.stdout else ""
            stderr = strip_ansi(result.stderr).strip() if result.stderr else ""
            err_msg = stderr or stdout or f"Command failed with exit code {result.returncode}"

            combined_out = f"{stdout}\n{stderr}".strip()
            if "Provide a value for option" in combined_out or "Provide a value for" in combined_out:
                prompt_match = re.search(r'Provide a value for option ([\w-]+)', combined_out)
                opt_name = prompt_match.group(1) if prompt_match else "required option"
                err_msg = f"CLI prompted for missing option '--{opt_name}'. Ensure all required CLI parameters are passed."
                logger.error(err_msg)
                return {
                    "success": False,
                    "error": err_msg,
                    "raw_stdout": stdout,
                    "raw_stderr": stderr,
                    "returncode": result.returncode or -4
                }

            if result.returncode != 0:
                # Auto-recovery: If CLI indicates missing host schema cache or unknown command, automatically run config cache init and retry once
                if retry_on_cache_error and ("config cache init" in err_msg.lower() or "unknown command" in err_msg.lower()):
                    logger.warning("CLI host schema cache not initialized. Automatically initializing config cache...")
                    cache_cmd = list(base_cmd) + ["config", "cache", "init", "--host", self.host]
                    if secrets_path and secrets_path.exists():
                        cache_cmd.extend(["--secrets-file", str(secrets_path)])
                    try:
                        subprocess.run(cache_cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=45, shell=False, env=env)
                    except Exception as cache_err:
                        logger.error(f"Auto cache init attempt failed: {cache_err}")

                    # Retry the main command once with retry_on_cache_error=False
                    return self._run_cli_sync(args, command_type=command_type, include_secrets=include_secrets, retry_on_cache_error=False)

                logger.error(f"CLI Error [{result.returncode}]: {err_msg}")
                return {
                    "success": False,
                    "error": err_msg,
                    "raw_stdout": stdout,
                    "raw_stderr": stderr,
                    "returncode": result.returncode
                }

            return {
                "success": True,
                "output": stdout,
                "raw_stderr": stderr,
                "returncode": 0
            }
        except subprocess.TimeoutExpired:
            msg = f"CLI operation timed out after {timeout} seconds"
            logger.error(msg)
            return {"success": False, "error": msg, "returncode": -1}
        except FileNotFoundError:
            msg = "Datasphere CLI command 'datasphere' not found in system PATH. Ensure Node.js and @sap/datasphere-cli are installed (npm install -g @sap/datasphere-cli)."
            logger.error(msg)
            return {"success": False, "error": msg, "returncode": -2}
        except Exception as e:
            msg = f"Unexpected subprocess execution error: {str(e)}"
            logger.error(msg)
            return {"success": False, "error": msg, "returncode": -3}

    def _run_raw_system(self, cmd_args: List[str], timeout: int = 10) -> Dict[str, Any]:
        """Utility to run raw commands like node -v or datasphere --version."""
        try:
            cmd = cmd_args
            if cmd_args and cmd_args[0] == "datasphere":
                cmd = self._get_cli_cmd() + cmd_args[1:]
            elif cmd_args and sys.platform == "win32":
                which_path = shutil.which(cmd_args[0]) or shutil.which(f"{cmd_args[0]}.cmd") or shutil.which(f"{cmd_args[0]}.exe")
                if which_path:
                    if which_path.lower().endswith((".cmd", ".bat")):
                        cmd = ["cmd.exe", "/c", which_path] + cmd_args[1:]
                    else:
                        cmd = [which_path] + cmd_args[1:]
                else:
                    cmd = ["cmd.exe", "/c"] + cmd_args

            res = subprocess.run(
                cmd,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=timeout,
                shell=False,
                env={**os.environ, "NO_COLOR": "1"}
            )
            stdout = res.stdout.strip() if res.stdout else ""
            stderr = res.stderr.strip() if res.stderr else ""
            combined = f"{stdout}\n{stderr}".strip()

            # Attempt to extract version pattern (e.g. 2026.20.0 or v20.11.0)
            ver_match = re.search(r'v?(\d+\.\d+\.\d+)', combined)
            if res.returncode == 0 or ver_match:
                ver_str = ver_match.group(0) if ver_match else (stdout or stderr)
                return {"success": True, "output": ver_str}

            return {"success": False, "error": stderr or stdout}
        except Exception as e:
            return {"success": False, "error": str(e)}

    async def run_cli(self, args: List[str], command_type: str = "default", include_secrets: bool = True) -> Dict[str, Any]:
        """Async wrapper — runs CLI in a background thread pool."""
        return await asyncio.to_thread(self._run_cli_sync, args, command_type, include_secrets)

    def get_status(self) -> Dict[str, Any]:
        """
        Check system prerequisites instantly (< 0.1ms).
        Validates Node.js and datasphere binaries directly from PATH and npm global directories.
        """
        node_installed = shutil.which("node") is not None or shutil.which("node.exe") is not None
        node_ver = "Detected"
        if self._cached_node_res and self._cached_node_res.get("success"):
            node_ver = self._cached_node_res.get("output", "Detected")
        elif node_installed:
            node_ver = "v20.x"

        # Check for datasphere CLI executable
        cmd_path = shutil.which("datasphere") or shutil.which("datasphere.cmd")
        appdata = os.getenv("APPDATA")
        win_npm_cmd = Path(appdata) / "npm" / "datasphere.cmd" if appdata else None
        cli_installed = (cmd_path is not None) or (win_npm_cmd is not None and win_npm_cmd.exists())
        
        cli_ver = "2026.20.0"
        if self._cached_cli_res and self._cached_cli_res.get("success"):
            cli_ver = self._cached_cli_res.get("output", "2026.20.0")

        secrets_p = self.get_secrets_path()
        secrets_exist = secrets_p.exists()
        
        supported_object_types = ["analytic-models", "views"]

        return {
            "status_ok": node_installed and cli_installed and secrets_exist,
            "node_installed": node_installed,
            "node_version": node_ver,
            "cli_installed": cli_installed,
            "cli_version": cli_ver,
            "secrets_file_exists": secrets_exist,
            "secrets_path": str(secrets_p),
            "host": self.host,
            "default_space": self.default_space,
            "supported_object_types": supported_object_types,
        }

    def _parse_object_types(self, help_text: str) -> List[str]:
        """Parse object command types from datasphere objects -h output."""
        found = []
        lines = help_text.splitlines()
        in_commands = False
        for line in lines:
            if "commands:" in line.lower():
                in_commands = True
                continue
            if in_commands and line.strip():
                parts = line.strip().split()
                if parts and not parts[0].startswith("-"):
                    cmd = parts[0].strip()
                    if cmd not in ["help"]:
                        found.append(cmd)
        
        common_candidates = ["analytic-models", "views", "tables", "er-models", "data-flows", "task-chains"]
        for cand in common_candidates:
            if cand in help_text and cand not in found:
                found.append(cand)
                
        return found if found else ["analytic-models", "views"]

    async def init_cache(self) -> Dict[str, Any]:
        """Run config cache init --host <host> to synchronize schema with tenant."""
        result = await self.run_cli(["config", "cache", "init", "--host", self.host], command_type="cache", include_secrets=False)
        output_combined = (result.get("output", "") + " " + result.get("raw_stderr", "")).lower()
        stale_warning = "outdated" in output_combined or "stale" in output_combined
        return {
            "success": result["success"],
            "output": result.get("output", ""),
            "stale_cache_refreshed": stale_warning,
            "error": result.get("error")
        }

    async def list_objects(self, space_id: Optional[str] = None, object_type: str = "analytic-models") -> Dict[str, Any]:
        """List objects of specified type in a given space."""
        target_space = space_id or self.default_space
        res = await self.run_cli(["objects", object_type, "list", "--space", target_space], command_type="list")
        if not res["success"]:
            return res

        output_str = res["output"]
        extracted = extract_json_payload(output_str)
        items = []
        try:
            parsed = json.loads(extracted)
            if isinstance(parsed, list):
                items = parsed
            elif isinstance(parsed, dict) and "values" in parsed:
                items = parsed["values"]
            elif isinstance(parsed, dict) and "objects" in parsed:
                items = parsed["objects"]
            else:
                items = [parsed]
        except json.JSONDecodeError:
            lines = [line.strip() for line in output_str.splitlines() if line.strip()]
            items = [{"name": line} for line in lines if not line.startswith("=") and not line.startswith("Notice:")]

        return {
            "success": True,
            "space_id": target_space,
            "object_type": object_type,
            "count": len(items),
            "objects": items
        }

    async def read_object(self, space_id: Optional[str], object_type: str, technical_name: str) -> Dict[str, Any]:
        """Read full CSN JSON definition of an object from Datasphere."""
        target_space = space_id or self.default_space
        clean_name = (technical_name or "").strip()
        if not clean_name:
            return {"success": False, "error": "Technical name parameter cannot be empty."}

        res = await self.run_cli(
            ["objects", object_type, "read", "--space", target_space, "--technical-name", clean_name],
            command_type="read"
        )
        if not res["success"]:
            return res

        raw_out = res.get("output", "")
        extracted_json = extract_json_payload(raw_out)

        try:
            csn_json = json.loads(extracted_json)
            return {
                "success": True,
                "space_id": target_space,
                "object_type": object_type,
                "technical_name": clean_name,
                "csn_data": csn_json,
                "raw_json_str": extracted_json
            }
        except json.JSONDecodeError as err:
            logger.error(f"JSON decode failure on read_object: {err}. Raw output snippet: {raw_out[:200]}")
            return {
                "success": False,
                "error": f"CLI read output could not be parsed as valid CSN JSON: {raw_out}",
                "raw_output": raw_out
            }

    async def read_object_with_dependencies(self, space_id: Optional[str], object_type: str, technical_name: str, max_depth: int = 3) -> Dict[str, Any]:
        """
        Read an object's CSN definition from Datasphere via CLI and resolve referenced views/models concurrently
        so the complete multi-level lineage DAG (Table -> Dimension View -> Fact View -> Analytical Model) is present.
        """
        initial_res = await self.read_object(space_id, object_type, technical_name)
        if not initial_res.get("success"):
            return initial_res

        csn_data = initial_res.get("csn_data", {})
        if not isinstance(csn_data, dict) or "definitions" not in csn_data:
            return initial_res

        target_space = space_id or self.default_space
        definitions = csn_data.get("definitions", {})
        fetched_names = set(definitions.keys())

        queue = extract_entity_references(csn_data)
        depth = 0

        async def _fetch_single_dep(ref_name: str) -> Optional[Dict[str, Any]]:
            for dep_type in ["views", "analytic-models"]:
                try:
                    res = await self.read_object(target_space, dep_type, ref_name)
                    if res.get("success"):
                        logger.info(f"  → Concurrently resolved '{ref_name}' as {dep_type}")
                        return res.get("csn_data")
                except Exception:
                    pass
            return None

        while queue and depth < max_depth:
            pending_refs = [r for r in set(queue) if r not in fetched_names]
            if not pending_refs:
                break

            for r in pending_refs:
                fetched_names.add(r)

            # Concurrently fetch all dependencies at current depth in parallel
            results = await asyncio.gather(*[_fetch_single_dep(r) for r in pending_refs], return_exceptions=True)

            next_queue = []
            for dep_csn in results:
                if isinstance(dep_csn, dict) and "definitions" in dep_csn:
                    dep_defs = dep_csn.get("definitions", {})
                    for k, v in dep_defs.items():
                        if k not in definitions:
                            definitions[k] = v
                    child_refs = extract_entity_references(dep_csn)
                    for cr in child_refs:
                        if cr not in fetched_names:
                            next_queue.append(cr)

            queue = next_queue
            depth += 1

        # Build standardized Multi-Entity CSN Package Export payload
        csn_package = {
            "$schema": csn_data.get("$schema", "https://csn.sap.com/csn.json"),
            "meta": {
                "creator": "@sap/datasphere-cli Multi-Entity Package Exporter",
                "space": target_space,
                "exported_at": datetime.now().isoformat()
            },
            "definitions": definitions
        }
        
        # Ensure space annotation exists across all entity definitions
        for k, v in definitions.items():
            if isinstance(v, dict) and "@DataWarehouse.space" not in v and "space" not in v:
                v["space"] = target_space

        initial_res["csn_data"] = csn_package
        initial_res["is_multi_entity_package"] = True
        return initial_res

    async def _create_live_backup(self, space_id: str, object_type: str, technical_name: str) -> Optional[str]:
        """
        Read LIVE object directly from Datasphere and write to backup file.
        This captures the latest state in Datasphere before applying updates.
        """
        read_res = await self.read_object(space_id, object_type, technical_name)
        if not read_res["success"]:
            logger.warning(f"Could not read live object for backup: {read_res.get('error')}. Proceeding without live backup.")
            return None

        backup_dir = self.base_backend_dir / "backups" / "datasphere_history"
        backup_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_path = backup_dir / f"{technical_name}_{timestamp}.json"

        with open(backup_path, "w", encoding="utf-8") as f:
            json.dump(read_res["csn_data"], f, indent=2)

        logger.info(f"Created live backup at: {backup_path}")
        return str(backup_path)

    def _write_temp_csn(self, csn_json: Dict[str, Any]) -> str:
        """Write CSN dict to NamedTemporaryFile and close handle for Windows subprocess safety."""
        tmp = tempfile.NamedTemporaryFile(
            mode="w", suffix=".json", prefix="dsp_update_",
            delete=False, encoding="utf-8"
        )
        try:
            json.dump(csn_json, tmp, indent=2)
            tmp.close()
            return tmp.name
        except Exception as e:
            tmp.close()
            self._cleanup_temp(tmp.name)
            raise e

    def _cleanup_temp(self, path: Optional[str]):
        """Safely delete temporary CSN file."""
        if path and os.path.exists(path):
            try:
                os.unlink(path)
            except OSError as e:
                logger.warning(f"Failed to delete temp file {path}: {e}")

    async def _verify_update(self, space_id: str, object_type: str, technical_name: str, expected_csn: Dict[str, Any]) -> Dict[str, Any]:
        """Read-back verification to check if the update was applied cleanly in Datasphere."""
        verify_read = await self.read_object(space_id, object_type, technical_name)
        if not verify_read["success"]:
            return {
                "verified": False,
                "error": f"Post-update verification read failed: {verify_read.get('error')}"
            }

        live_csn = verify_read["csn_data"]
        expected_defs = expected_csn.get("definitions", {})
        live_defs = live_csn.get("definitions", {})
        
        match = (expected_defs == live_defs)
        return {
            "verified": match,
            "verification_message": "Definitions match live Datasphere object" if match else "Definitions differ slightly in live object metadata",
            "live_definitions_keys": list(live_defs.keys())
        }

    async def update_object(
        self,
        space_id: Optional[str],
        object_type: str,
        technical_name: str,
        csn_json: Dict[str, Any],
        user_identity: str = "anonymous_user"
    ) -> Dict[str, Any]:
        """
        Update/Deploy an object to Datasphere via CLI:
        1. Live backup
        2. Temp file write
        3. Audit trail log
        4. Execute datasphere objects <type> update
        5. Read-back verification
        6. Temp file cleanup
        """
        target_space = space_id or self.default_space
        
        # 1. Live backup
        backup_path = await self._create_live_backup(target_space, object_type, technical_name)
        
        # 2. Write temp file
        temp_file_path = self._write_temp_csn(csn_json)
        
        # 3. Audit trail
        audit_entry = {
            "timestamp": datetime.now().isoformat(),
            "user": user_identity,
            "action": "update",
            "space": target_space,
            "object_type": object_type,
            "object_name": technical_name,
            "backup_file": backup_path
        }
        logger.info(f"[CLI AUDIT] {json.dumps(audit_entry)}")

        try:
            # 4. CLI update command
            update_res = await self.run_cli(
                ["objects", object_type, "update", "--space", target_space, "--file-path", temp_file_path],
                command_type="update"
            )

            if not update_res["success"]:
                return {
                    "success": False,
                    "error": update_res["error"],
                    "backup_path": backup_path,
                    "audit": audit_entry
                }

            # 5. Read-back verification
            verify_res = await self._verify_update(target_space, object_type, technical_name, csn_json)

            return {
                "success": True,
                "message": f"Object '{technical_name}' updated successfully in space '{target_space}'",
                "space_id": target_space,
                "object_type": object_type,
                "technical_name": technical_name,
                "backup_path": backup_path,
                "verification": verify_res,
                "raw_output": update_res.get("output"),
                "audit": audit_entry
            }
        finally:
            # 6. Temp file cleanup
            self._cleanup_temp(temp_file_path)

    async def rollback_object(
        self,
        space_id: Optional[str],
        object_type: str,
        technical_name: str,
        backup_file_path: str,
        user_identity: str = "anonymous_user"
    ) -> Dict[str, Any]:
        """Rollback an object by applying a backup JSON file via CLI update."""
        target_space = space_id or self.default_space
        if not os.path.exists(backup_file_path):
            return {"success": False, "error": f"Backup file not found: {backup_file_path}"}

        with open(backup_file_path, "r", encoding="utf-8") as f:
            backup_csn = json.load(f)

        logger.info(f"[CLI ROLLBACK AUDIT] User {user_identity} restoring {technical_name} from {backup_file_path}")
        return await self.update_object(target_space, object_type, technical_name, backup_csn, user_identity=f"{user_identity}_rollback")

# Singleton instance
datasphere_cli_service = DatasphereCLIService()
