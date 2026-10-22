"""Player statistics computed from ball-by-ball data.

One pass over the balls produces batting, bowling and fielding numbers plus an
MVP points score, so leaderboards, awards, profiles and exports always agree.
"""

from collections import defaultdict

from apps.matches.rules import balls_to_overs

from .models import Ball

# MVP points
PTS_RUN = 1
PTS_FOUR_BONUS = 1
PTS_SIX_BONUS = 2
PTS_30_BONUS = 4
PTS_50_BONUS = 8
PTS_WICKET = 20
PTS_3W_BONUS = 8
PTS_5W_BONUS = 16
PTS_DOT = 1
PTS_MAIDEN = 8
PTS_CATCH = 8
PTS_STUMPING = 12
PTS_RUN_OUT = 10


def _blank():
    return {
        # batting
        "innings": 0, "runs": 0, "balls": 0, "fours": 0, "sixes": 0, "outs": 0,
        "highest": 0, "highest_not_out": False, "thirties": 0, "fifties": 0,
        # bowling
        "bowl_balls": 0, "runs_conceded": 0, "wickets": 0, "wides": 0, "noballs": 0,
        "dots": 0, "maidens": 0, "best_wickets": 0, "best_runs": 0,
        # fielding
        "catches": 0, "stumpings": 0, "run_outs": 0,
        "matches": set(),
    }


def counted_balls():
    """Balls that count towards player statistics: super overs are excluded."""
    return Ball.objects.filter(innings__super_over=0)


def compute_player_stats(balls):
    """`balls` is a Ball queryset (or iterable). Returns {player_id: stats dict}."""
    if hasattr(balls, "select_related"):
        balls = balls.select_related("innings").order_by("innings_id", "sequence")
    stats = defaultdict(_blank)
    bat_inn = defaultdict(lambda: {"runs": 0, "out": False})          # (innings, player)
    bowl_inn = defaultdict(lambda: {"wkts": 0, "runs": 0})           # (innings, bowler)
    overs = defaultdict(lambda: {"legal": 0, "runs": 0})             # (innings, over, bowler)

    for b in balls:
        match_id = b.innings.match_id
        for pid in (b.striker_id, b.non_striker_id):
            bat_inn[(b.innings_id, pid)]  # touch: counts as a batting innings
            stats[pid]["matches"].add(match_id)
        stats[b.bowler_id]["matches"].add(match_id)

        # batting
        s = stats[b.striker_id]
        s["runs"] += b.runs_scored
        if not b.is_wide:
            s["balls"] += 1
        if b.is_boundary and b.runs_scored == 4:
            s["fours"] += 1
        if b.is_boundary and b.runs_scored == 6:
            s["sixes"] += 1
        bat_inn[(b.innings_id, b.striker_id)]["runs"] += b.runs_scored
        if b.is_wicket and b.dismissed_player_id:
            bat_inn[(b.innings_id, b.dismissed_player_id)]["out"] = True
            stats[b.dismissed_player_id]["outs"] += 1

        # bowling
        bw = stats[b.bowler_id]
        bw["runs_conceded"] += b.bowler_runs
        bowl_inn[(b.innings_id, b.bowler_id)]["runs"] += b.bowler_runs
        over = overs[(b.innings_id, b.over_number, b.bowler_id)]
        over["runs"] += b.bowler_runs
        if b.is_wide:
            bw["wides"] += 1
        if b.is_noball:
            bw["noballs"] += 1
        if b.is_legal:
            bw["bowl_balls"] += 1
            over["legal"] += 1
            if b.bowler_runs == 0:
                bw["dots"] += 1
        if b.is_bowler_wicket:
            bw["wickets"] += 1
            bowl_inn[(b.innings_id, b.bowler_id)]["wkts"] += 1

        # fielding
        if b.is_wicket and b.fielder_id:
            f = stats[b.fielder_id]
            if b.wicket_type == Ball.WicketType.CAUGHT:
                f["catches"] += 1
            elif b.wicket_type == Ball.WicketType.STUMPED:
                f["stumpings"] += 1
            elif b.wicket_type == Ball.WicketType.RUN_OUT:
                f["run_outs"] += 1

    for (_, pid), inn in bat_inn.items():
        s = stats[pid]
        s["innings"] += 1
        if inn["runs"] >= 50:
            s["fifties"] += 1
        elif inn["runs"] >= 30:
            s["thirties"] += 1
        if inn["runs"] > s["highest"] or (inn["runs"] == s["highest"] and not inn["out"]):
            s["highest"], s["highest_not_out"] = inn["runs"], not inn["out"]

    for (_, pid), inn in bowl_inn.items():
        s = stats[pid]
        figures = (inn["wkts"], -inn["runs"])
        if "_best" not in s or figures > s["_best"]:
            s["_best"] = figures
            s["best_wickets"], s["best_runs"] = inn["wkts"], inn["runs"]
        s.setdefault("_hauls", []).append(inn["wkts"])

    for (_, _, pid), over in overs.items():
        if over["legal"] == 6 and over["runs"] == 0:
            stats[pid]["maidens"] += 1

    for s in stats.values():
        s["matches"] = len(s["matches"])
        s["overs"] = str(balls_to_overs(s["bowl_balls"]))
        s["strike_rate"] = round(s["runs"] * 100 / s["balls"], 2) if s["balls"] else 0
        s["average"] = round(s["runs"] / s["outs"], 2) if s["outs"] else None
        s["economy"] = round(s["runs_conceded"] * 6 / s["bowl_balls"], 2) if s["bowl_balls"] else None
        s["best_bowling"] = f"{s['best_wickets']}/{s['best_runs']}" if s["bowl_balls"] else None
        hauls = s.pop("_hauls", [])
        s.pop("_best", None)
        s["points"] = (
            s["runs"] * PTS_RUN + s["fours"] * PTS_FOUR_BONUS + s["sixes"] * PTS_SIX_BONUS
            + s["thirties"] * PTS_30_BONUS + s["fifties"] * PTS_50_BONUS
            + s["wickets"] * PTS_WICKET + s["dots"] * PTS_DOT + s["maidens"] * PTS_MAIDEN
            + sum(PTS_5W_BONUS if w >= 5 else PTS_3W_BONUS if w >= 3 else 0 for w in hauls)
            + s["catches"] * PTS_CATCH + s["stumpings"] * PTS_STUMPING + s["run_outs"] * PTS_RUN_OUT
        )
    return dict(stats)
