from django.urls import path

from .consumers import LiveConsumer

websocket_urlpatterns = [
    path("ws/matches/<uuid:match_id>/", LiveConsumer.as_asgi()),
    path("ws/tournaments/<uuid:tournament_id>/", LiveConsumer.as_asgi()),
]
