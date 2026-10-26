from django.urls import path

from . import views

urlpatterns = [
    path("", views.ManagedUserListView.as_view(), name="user-list"),
    path("<uuid:pk>/", views.ManagedUserDetailView.as_view(), name="user-detail"),
]
