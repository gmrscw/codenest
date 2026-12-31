from fastapi import FastAPI

from .routers import ai, auth, internal, rooms, workspace

app = FastAPI(title="Codenest API", docs_url="/api/docs", openapi_url="/api/openapi.json")
for module in (auth, rooms, workspace, ai, internal):
    app.include_router(module.router)


@app.get("/api/health", tags=["health"])
def health() -> dict:
    return {"ok": True}
