"""WebSocket feeds for live viewers.

ws/matches/<id>/      – a message whenever that match changes
ws/tournaments/<id>/  – a message whenever any match in the tournament changes

Messages are just {"type": "update", ...ids}; clients then re-fetch over HTTP,
so the socket never carries anything private and needs no authentication.
"""

from channels.generic.websocket import AsyncJsonWebsocketConsumer

from .realtime import match_group, tournament_group


class LiveConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        kwargs = self.scope["url_route"]["kwargs"]
        if "match_id" in kwargs:
            self.group = match_group(kwargs["match_id"])
        else:
            self.group = tournament_group(kwargs["tournament_id"])
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.accept()

    async def disconnect(self, code):
        await self.channel_layer.group_discard(self.group, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if content.get("type") == "ping":
            await self.send_json({"type": "pong"})

    async def live_update(self, event):
        await self.send_json({
            "type": "update",
            "match_id": event["match_id"],
            "tournament_id": event["tournament_id"],
        })
