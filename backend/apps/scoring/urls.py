from django.urls import path

from . import views

urlpatterns = [
    path("matches/<uuid:match_id>/live/", views.LiveStateView.as_view(), name="match-live"),
    # Older clients used /scorecard/; it returns the same payload.
    path("matches/<uuid:match_id>/scorecard/", views.LiveStateView.as_view(), name="scorecard"),
    path("matches/<uuid:match_id>/version/", views.MatchVersionView.as_view(), name="match-version"),
    path("matches/<uuid:match_id>/ball/", views.RecordBallView.as_view(), name="record-ball"),
    path("matches/<uuid:match_id>/undo-ball/", views.UndoBallView.as_view(), name="undo-ball"),
    path("matches/<uuid:match_id>/revert-ball/", views.RevertBallView.as_view(), name="revert-ball"),
    path("matches/<uuid:match_id>/crease/", views.CreaseView.as_view(), name="crease"),
    path("tournaments/<uuid:tournament_id>/stats/", views.TournamentStatsView.as_view(), name="tournament-stats"),
    path("players/<uuid:player_id>/stats/", views.PlayerProfileView.as_view(), name="player-stats"),
]
