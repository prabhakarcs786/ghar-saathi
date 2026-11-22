"""HTTP API: read-only views for the dashboard and coordinator decisions. Agent tools run only inside the server."""
import hmac
import os
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .desk import Desk, NotFound, Refused
from .live import Connect, Lines, gemini_connect, serve


class Decision(BaseModel):
    approved: bool
    price_low: int | None = Field(default=None, gt=0)
    price_high: int | None = Field(default=None, gt=0)


def create_app(desk: Desk | None = None, coordinator_key: str | None = None, connect: Connect | None = None) -> FastAPI:
    desk = desk or Desk(os.environ.get('GHARSAATHI_DB', 'gharsaathi.db'))
    key = coordinator_key if coordinator_key is not None else os.environ.get('GHARSAATHI_COORDINATOR_KEY', '')
    app = FastAPI(title='GharSaathi backend', version='0.1.0')
    app.state.desk = desk
    origins = [origin for origin in os.environ.get('GHARSAATHI_ORIGINS', 'http://127.0.0.1:5173,http://localhost:5173').split(',') if origin]
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=['GET', 'POST'], allow_headers=['Content-Type', 'X-Coordinator-Key'])

    def coordinator(x_coordinator_key: Annotated[str, Header()] = '') -> None:
        if not key:
            raise HTTPException(503, 'Coordinator actions are disabled: set GHARSAATHI_COORDINATOR_KEY.')
        if not hmac.compare_digest(x_coordinator_key.encode(), key.encode()):
            raise HTTPException(401, 'Invalid coordinator key.')

    @app.get('/api/health')
    def health() -> dict[str, str]:
        return {'status': 'ok'}

    lines = Lines(int(os.environ.get('GHARSAATHI_MAX_CALLS', '3')), int(os.environ.get('GHARSAATHI_CALLS_PER_HOUR', '60')))
    connector: list[Connect] = [connect] if connect else []

    def live_connector() -> Connect:
        if not connector:
            connector.append(gemini_connect())
        return connector[0]

    @app.websocket('/api/live')
    async def live(ws: WebSocket) -> None:
        await serve(ws, desk, live_connector, origins, lines)

    @app.get('/api/sessions')
    def sessions() -> list[dict[str, Any]]:
        return desk.sessions()

    @app.get('/api/sessions/{session_id}')
    def session(session_id: str) -> dict[str, Any]:
        try:
            return desk.session(session_id)
        except NotFound as error:
            raise HTTPException(404, str(error)) from error

    @app.get('/api/bookings')
    def bookings() -> list[dict[str, Any]]:
        return desk.bookings()

    @app.get('/api/approvals')
    def approvals() -> list[dict[str, Any]]:
        return desk.approvals()

    @app.get('/api/events')
    def events() -> list[dict[str, Any]]:
        return desk.events()

    @app.post('/api/approvals/{approval_id}', dependencies=[Depends(coordinator)])
    def decide(approval_id: int, decision: Decision) -> dict[str, Any]:
        try:
            return desk.decide_approval(approval_id, decision.approved, decision.price_low, decision.price_high)
        except NotFound as error:
            raise HTTPException(404, str(error)) from error
        except Refused as error:
            raise HTTPException(422, str(error)) from error

    static = os.environ.get('GHARSAATHI_STATIC_DIR')
    if static and os.path.isdir(static):
        app.mount('/', StaticFiles(directory=static, html=True), name='site')
    return app
