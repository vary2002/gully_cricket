"""Pool standings (points table + net run rate)."""

from apps.matches.models import Match
from apps.matches.rules import max_wickets, overs_to_balls
from apps.scoring.engine import innings_balls_allowed, match_dls

POINTS_WIN = 2
POINTS_TIE = 1
POINTS_NO_RESULT = 1


def _empty_row(team):
    return {
        "id": str(team.id),
        "name": team.name,
        "P": 0, "W": 0, "L": 0, "T": 0, "NR": 0, "Pts": 0,
        "runs_scored": 0, "balls_faced": 0, "runs_conceded": 0, "balls_bowled": 0,
    }


def _innings_balls_for_nrr(innings, match, tournament):
    """Balls to use for NRR: an all-out side is charged its full quota of overs."""
    if innings.total_wickets >= max_wickets(innings.batting_team, tournament):
        return innings_balls_allowed(innings)
    return overs_to_balls(innings.total_overs)



def compute_pool_standings(pool, tournament):
    teams = list(pool.teams.all())
    stats = {str(t.id): _empty_row(t) for t in teams}

    matches = (
        Match.objects.filter(
            pool=pool,
            stage=Match.Stage.POOL,
            status__in=[Match.Status.COMPLETED, Match.Status.FORFEITED, Match.Status.ABANDONED],
        )
        .select_related("tournament")
        .prefetch_related("innings__batting_team__players", "innings__interruptions")
    )

    for m in matches:
        t1, t2 = str(m.team1_id), str(m.team2_id)
        if t1 not in stats or t2 not in stats:
            continue
        stats[t1]["P"] += 1
        stats[t2]["P"] += 1
        winner = str(m.winner_id) if m.winner_id else None

        if m.status == Match.Status.ABANDONED:
            for t in (t1, t2):
                stats[t]["NR"] += 1
                stats[t]["Pts"] += POINTS_NO_RESULT
            continue

        if m.status == Match.Status.FORFEITED:
            # Forfeits award the points but are excluded from NRR.
            if winner:
                loser = t2 if winner == t1 else t1
                stats[winner]["W"] += 1
                stats[winner]["Pts"] += POINTS_WIN
                stats[loser]["L"] += 1
            continue

        innings = {i.innings_number: i for i in m.innings.all() if not i.super_over}
        inn1, inn2 = innings.get(1), innings.get(2)
        if not inn1 or not inn2:
            continue

        rain = match_dls(m, inn1, inn2)
        for inn in (inn1, inn2):
            runs, balls = inn.total_runs, _innings_balls_for_nrr(inn, m, tournament)
            if rain and rain["target"]:
                if inn is inn1:
                    runs, balls = rain["target"] - 1, rain["team2_balls"]
                elif inn.total_wickets >= max_wickets(inn.batting_team, tournament):
                    balls = rain["team2_balls"]
            bat, bowl = str(inn.batting_team_id), str(inn.bowling_team_id)
            stats[bat]["runs_scored"] += runs
            stats[bat]["balls_faced"] += balls
            stats[bowl]["runs_conceded"] += runs
            stats[bowl]["balls_bowled"] += balls

        if winner:
            loser = t2 if winner == t1 else t1
            stats[winner]["W"] += 1
            stats[winner]["Pts"] += POINTS_WIN
            stats[loser]["L"] += 1
        else:
            for t in (t1, t2):
                stats[t]["T"] += 1
                stats[t]["Pts"] += POINTS_TIE

    rows = []
    for s in stats.values():
        rr_for = s["runs_scored"] * 6 / s["balls_faced"] if s["balls_faced"] else 0
        rr_against = s["runs_conceded"] * 6 / s["balls_bowled"] if s["balls_bowled"] else 0
        s["NRR"] = round(rr_for - rr_against, 3)
        for key in ("runs_scored", "balls_faced", "runs_conceded", "balls_bowled"):
            del s[key]
        rows.append(s)

    rows.sort(key=lambda r: (-r["Pts"], -r["NRR"], -r["W"], r["name"].lower()))
    for i, row in enumerate(rows):
        row["pos"] = i + 1
    return rows


def compute_standings(tournament):
    """Standings for every pool, ordered by pool name."""
    return [
        {"pool": {"id": str(pool.id), "name": pool.name},
         "standings": compute_pool_standings(pool, tournament)}
        for pool in tournament.pools.prefetch_related("teams").order_by("name")
    ]
