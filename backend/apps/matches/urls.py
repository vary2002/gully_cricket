from django.urls import path

from . import views

# Fixture / knockout / final generation lives in apps.tournament.urls.
urlpatterns = [
    path("tournaments/<uuid:tournament_id>/matches/", views.MatchListView.as_view(), name="match-list"),
    path("matches/feed/", views.MatchFeedView.as_view(), name="match-feed"),
    path("matches/<uuid:pk>/", views.MatchDetailView.as_view(), name="match-detail"),
    path("matches/<uuid:pk>/toss/", views.TossView.as_view(), name="match-toss"),
    path("matches/<uuid:pk>/start-innings/", views.StartInningsView.as_view(), name="match-start-innings"),
    path("matches/<uuid:pk>/forfeit/", views.ForfeitView.as_view(), name="match-forfeit"),
    path("matches/<uuid:pk>/abandon/", views.AbandonView.as_view(), name="match-abandon"),
    path("matches/<uuid:pk>/reduce-overs/", views.ReduceOversView.as_view(), name="match-reduce-overs"),
    path("matches/<uuid:pk>/super-over/", views.SuperOverView.as_view(), name="super-over"),
    path("matches/<uuid:pk>/super-over/start/", views.SuperOverStartView.as_view(), name="super-over-start"),
    path("matches/<uuid:pk>/mom/", views.MOMRecommendationView.as_view(), name="mom-recommendation"),
    path("matches/<uuid:pk>/mom/override/", views.MOMOverrideView.as_view(), name="mom-override"),
]
