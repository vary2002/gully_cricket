"""Live viewers get a WebSocket message when a match changes."""

import pytest
from asgiref.sync import async_to_sync, sync_to_async
from channels.testing import WebsocketCommunicator

from apps.matches.realtime import broadcast_match_update
from apps.tournament.lifecycle import generate_fixtures
from config.asgi import application

pytestmark = pytest.mark.django_db


def test_match_and_tournament_feeds_receive_updates(make_tournament):
    t = make_tournament()
    generate_fixtures(t)
    match = t.matches.first()

    async def run():
        headers = [(b"origin", b"http://localhost")]
        match_ws = WebsocketCommunicator(application, f"/ws/matches/{match.id}/", headers)
        tour_ws = WebsocketCommunicator(application, f"/ws/tournaments/{t.id}/", headers)
        assert (await match_ws.connect())[0]
        assert (await tour_ws.connect())[0]

        await sync_to_async(broadcast_match_update)(match)

        for ws in (match_ws, tour_ws):
            msg = await ws.receive_json_from(timeout=2)
            assert msg == {"type": "update", "match_id": str(match.id), "tournament_id": str(t.id)}
            await ws.disconnect()

    async_to_sync(run)()


def test_unknown_origin_is_rejected(make_tournament):
    t = make_tournament()

    async def run():
        ws = WebsocketCommunicator(application, f"/ws/tournaments/{t.id}/", [(b"origin", b"http://evil.example")])
        connected, _ = await ws.connect()
        assert not connected

    async_to_sync(run)()
