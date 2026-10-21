import io
import re

from django.http import HttpResponse
from openpyxl import Workbook
from rest_framework import views
from rest_framework.permissions import IsAuthenticated

from apps.matches.models import Match
from apps.scoring.models import Ball
from apps.scoring.stats import compute_player_stats
from apps.teams.models import Player, Team
from apps.tournament.access import get_owned_tournament
from apps.tournament.standings import compute_standings


class ExportTournamentView(views.APIView):
    """Export full tournament data as a multi-sheet Excel file (organizer only)."""

    permission_classes = [IsAuthenticated]

    def get(self, request, tournament_id):
        tournament = get_owned_tournament(request.user, tournament_id)
        wb = Workbook()

        ws = wb.active
        ws.title = "Summary"
        ws.append(["Tournament Name", tournament.name])
        ws.append(["Overs per Match", tournament.overs])
        ws.append(["Total Teams", tournament.total_teams])
        ws.append(["Players per Team", tournament.players_per_team])
        ws.append(["Pools", tournament.pool_count])
        ws.append(["Status", tournament.get_status_display()])
        ws.append(["Man of the Tournament", tournament.mot_player.name if tournament.mot_player else "—"])
        ws.append(["Created", tournament.created_at.strftime("%Y-%m-%d %H:%M")])

        ws_teams = wb.create_sheet("Teams")
        ws_teams.append(["Team", "Pool", "Player"])
        for team in Team.objects.filter(tournament=tournament).select_related("pool").prefetch_related("players"):
            for player in team.players.all():
                ws_teams.append([team.name, team.pool.name if team.pool else "—", player.name])

        ws_table = wb.create_sheet("Points Table")
        ws_table.append(["Pool", "Pos", "Team", "P", "W", "L", "T", "NR", "Pts", "NRR"])
        for pool in compute_standings(tournament):
            for r in pool["standings"]:
                ws_table.append([pool["pool"]["name"], r["pos"], r["name"], r["P"], r["W"], r["L"],
                                 r["T"], r["NR"], r["Pts"], r["NRR"]])

        ws_matches = wb.create_sheet("Match Results")
        ws_matches.append(["Match #", "Stage", "Team 1", "Team 2", "Status", "Winner", "Result", "MOM"])
        for m in Match.objects.filter(tournament=tournament).select_related("team1", "team2", "winner", "mom_player"):
            ws_matches.append([
                m.match_number, m.get_stage_display(), m.team1.name, m.team2.name, m.get_status_display(),
                m.winner.name if m.winner else "—", m.result_summary, m.mom_player.name if m.mom_player else "—",
            ])

        stats = compute_player_stats(Ball.objects.filter(innings__match__tournament=tournament))
        players = list(Player.objects.filter(team__tournament=tournament).select_related("team"))

        ws_bat = wb.create_sheet("Batting")
        ws_bat.append(["Player", "Team", "Inns", "Runs", "Balls", "4s", "6s", "HS", "Avg", "SR"])
        ws_bowl = wb.create_sheet("Bowling")
        ws_bowl.append(["Player", "Team", "Overs", "Runs", "Wkts", "Best", "Econ", "Maidens", "Wides", "No Balls"])
        ws_field = wb.create_sheet("Fielding")
        ws_field.append(["Player", "Team", "Catches", "Stumpings", "Run Outs"])
        for p in players:
            s = stats.get(p.id)
            if not s:
                continue
            if s["innings"]:
                hs = f"{s['highest']}{'*' if s['highest_not_out'] else ''}"
                ws_bat.append([p.name, p.team.name, s["innings"], s["runs"], s["balls"], s["fours"], s["sixes"],
                               hs, s["average"] if s["average"] is not None else "—", s["strike_rate"]])
            if s["bowl_balls"] or s["wides"] or s["noballs"]:
                ws_bowl.append([p.name, p.team.name, s["overs"], s["runs_conceded"], s["wickets"],
                                s["best_bowling"] or "—", s["economy"] if s["economy"] is not None else "—",
                                s["maidens"], s["wides"], s["noballs"]])
            if s["catches"] or s["stumpings"] or s["run_outs"]:
                ws_field.append([p.name, p.team.name, s["catches"], s["stumpings"], s["run_outs"]])

        buffer = io.BytesIO()
        wb.save(buffer)
        safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", tournament.name).strip("_") or "tournament"
        response = HttpResponse(
            buffer.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="{safe_name}_export.xlsx"'
        return response
