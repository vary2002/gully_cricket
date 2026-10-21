"""Push "something changed" notifications to live viewers.

Viewers re-fetch the match when they get a message, so the payload stays tiny.
If no channel layer is configured this is a no-op and clients fall back to polling.
"""

import logging

logger = logging.getLogger(__name__)


def match_group(match_id):
    return f"match_{match_id}"


def tournament_group(tournament_id):
    return f"tournament_{tournament_id}"


def broadcast_match_update(match):
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer
    except ImportError:
        return
    layer = get_channel_layer()
    if layer is None:
        return
    message = {"type": "live.update", "match_id": str(match.id), "tournament_id": str(match.tournament_id)}
    try:
        async_to_sync(layer.group_send)(match_group(match.id), message)
        async_to_sync(layer.group_send)(tournament_group(match.tournament_id), message)
    except Exception:  # never let a notification failure break scoring
        logger.warning("Live update broadcast failed", exc_info=True)
