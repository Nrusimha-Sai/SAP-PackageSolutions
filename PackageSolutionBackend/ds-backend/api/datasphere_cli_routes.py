from fastapi import APIRouter, HTTPException, Query, Body
from pydantic import BaseModel
from typing import Optional, Dict, Any, List
import logging

from services.datasphere_cli_service import datasphere_cli_service
# Import app_state only for update/rollback operations that need current session
from api.routes import app_state

logger = logging.getLogger("datasphere_cli_routes")

router = APIRouter()

class CLIReadRequest(BaseModel):
    space_id: Optional[str] = "RADH_S3P"
    object_type: str = "analytic-models"
    technical_name: str

class CLIUpdateRequest(BaseModel):
    space_id: Optional[str] = "RADH_S3P"
    object_type: str = "analytic-models"
    technical_name: str
    user_identity: Optional[str] = "developer"

class CLIRollbackRequest(BaseModel):
    space_id: Optional[str] = "RADH_S3P"
    object_type: str = "analytic-models"
    technical_name: str
    backup_file_path: str
    user_identity: Optional[str] = "developer"

@router.get("/status")
def get_cli_status():
    """
    Get system prerequisites status: Node.js, CLI version, secrets file status, host, supported object types.
    """
    try:
        return datasphere_cli_service.get_status()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/init-cache")
async def init_cli_cache():
    """
    Initialize / refresh CLI schema cache with SAP Datasphere tenant.
    """
    try:
        res = await datasphere_cli_service.init_cache()
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/objects")
async def list_space_objects(
    space_id: Optional[str] = Query("RADH_S3P", description="Datasphere Space ID"),
    object_type: Optional[str] = Query("analytic-models", description="Object type (analytic-models, views, etc.)")
):
    """
    List deployed objects in a Datasphere space by type.
    """
    try:
        res = await datasphere_cli_service.list_objects(space_id, object_type or "analytic-models")
        if not res.get("success"):
            raise HTTPException(status_code=400, detail=res.get("error", "Failed to list objects"))
        return res
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/read")
async def read_cli_object(req: CLIReadRequest):
    """
    Read an object's full CSN definition from Datasphere via CLI.
    
    This endpoint ONLY fetches and returns the raw CSN JSON.
    It does NOT touch app_state — the frontend is responsible for sending the
    returned CSN to POST /api/ds/upload (the single canonical ingestion path),
    which ensures identical state initialization for both GitHub and CLI imports.
    """
    try:
        res = await datasphere_cli_service.read_object_with_dependencies(req.space_id, req.object_type, req.technical_name)
        if not res.get("success"):
            raise HTTPException(status_code=400, detail=res.get("error", "Failed to read object from Datasphere"))

        csn_json = res["csn_data"]
        target_space = req.space_id or "RADH_S3P"

        # Ensure every definition has a space annotation so the graph engine can group them
        if isinstance(csn_json, dict) and "definitions" in csn_json and isinstance(csn_json["definitions"], dict):
            for k, v in csn_json["definitions"].items():
                if isinstance(v, dict) and "@DataWarehouse.space" not in v and "space" not in v:
                    v["space"] = target_space

        logger.info(f"CLI read complete for '{req.technical_name}': {len(csn_json.get('definitions', {}))} definitions found")

        return {
            "message": f"Object '{req.technical_name}' fetched via CLI successfully",
            "space_id": res["space_id"],
            "object_type": res["object_type"],
            "technical_name": res["technical_name"],
            "csn_data": csn_json
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"CLI read error for '{req.technical_name}': {e}")
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/update")
async def update_cli_object(req: CLIUpdateRequest):
    """
    Update/Deploy current in-memory CSN to SAP Datasphere via CLI:
    Performs Live Backup -> Writes CSN Temp File -> Executes Update -> Read-Back Verification -> Cleanup.
    """
    if not app_state.current_json:
        raise HTTPException(status_code=400, detail="No active JSON in session. Read an object via CLI or upload first.")

    try:
        csn_json = app_state.current_json
        res = await datasphere_cli_service.update_object(
            space_id=req.space_id,
            object_type=req.object_type,
            technical_name=req.technical_name,
            csn_json=csn_json,
            user_identity=req.user_identity or "developer"
        )

        if not res.get("success"):
            raise HTTPException(status_code=500, detail=res.get("error", "CLI update execution failed"))

        return res
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/rollback")
async def rollback_cli_object(req: CLIRollbackRequest):
    """
    Rollback an object in Datasphere by re-deploying a previous backup JSON file via CLI update.
    """
    try:
        res = await datasphere_cli_service.rollback_object(
            space_id=req.space_id,
            object_type=req.object_type,
            technical_name=req.technical_name,
            backup_file_path=req.backup_file_path,
            user_identity=req.user_identity or "developer"
        )

        if not res.get("success"):
            raise HTTPException(status_code=500, detail=res.get("error", "CLI rollback execution failed"))

        return res
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
