from django.urls import path

from . import views

urlpatterns = [
    path("", views.TournamentListCreateView.as_view(), name="tournament-list-create"),
    path("<uuid:pk>/", views.TournamentDetailView.as_view(), name="tournament-detail"),
    path("<uuid:tournament_id>/reset/", views.TournamentResetView.as_view(), name="tournament-reset"),
    path("<uuid:tournament_id>/progress/", views.TournamentProgressView.as_view(), name="tournament-progress"),
    path("<uuid:tournament_id>/scorers/", views.ScorerListView.as_view(), name="tournament-scorers"),
    path("<uuid:tournament_id>/pools/", views.PoolListView.as_view(), name="pool-list"),
    path(
        "<uuid:tournament_id>/pools/randomize/",
        views.PoolRandomizeView.as_view(),
        name="pool-randomize",
    ),
    path("<uuid:tournament_id>/standings/", views.StandingsView.as_view(), name="standings"),
    path("<uuid:tournament_id>/mot/", views.MOTCalculationView.as_view(), name="mot"),
    path(
        "<uuid:tournament_id>/matches/generate/",
        views.LifecycleView.as_view(action="generate_fixtures"),
        name="match-generate",
    ),
    path(
        "<uuid:tournament_id>/matches/generate-knockouts/",
        views.LifecycleView.as_view(action="generate_knockouts"),
        name="match-generate-knockouts",
    ),
    path(
        "<uuid:tournament_id>/matches/generate-final/",
        views.LifecycleView.as_view(action="generate_final"),
        name="match-generate-final",
    ),
]
