"""Duckworth/Lewis/Stern (Standard Edition) revised targets for interrupted matches.

Follows the ECB/ICC "D/L/S methodology of re-calculating the target score":

* Resources are read from the Standard Edition table (`dls_table.RESOURCES`) for the
  balls left and wickets lost. Short matches use the same table (a 6-over innings
  starts with the resources of "6 overs left, 0 down").
* Each stoppage costs (resources left before it) - (resources left after it) at the
  same wickets; terminating an innings costs everything that was left (rule 3.4).
* R1 / R2 = resources at the start of the innings minus everything lost.
* Target T = floor(S x R2/R1) + 1 when R2 <= R1, else floor(S + (R2-R1) x G50/100) + 1.
  The par score (match called off during the chase) is the same without the +1.

Gully adaptation: the table assumes ten wickets. A side with fewer batters (e.g. six
players, so five wickets) has its wickets lost scaled onto the ten-wicket table, with
linear interpolation between columns. A full side of eleven uses the table exactly.
"""

import math

from django.conf import settings

from .dls_table import RESOURCES

TABLE_WICKETS = 10
TABLE_BALLS = len(RESOURCES) - 1  # 300 = 50 overs


def resource(balls_left, wickets_lost, max_wickets=TABLE_WICKETS):
    """% of a full 50-over innings' resources left with `balls_left` and `wickets_lost`."""
    if balls_left <= 0 or wickets_lost >= max_wickets:
        return 0.0
    row = RESOURCES[min(balls_left, TABLE_BALLS)]
    if max_wickets == TABLE_WICKETS:
        return row[wickets_lost]
    scaled = wickets_lost * TABLE_WICKETS / max_wickets
    low = int(scaled)
    frac = scaled - low
    high_value = row[low + 1] if low + 1 < TABLE_WICKETS else 0.0
    return row[low] + (high_value - row[low]) * frac


def resource_lost(stoppage, max_wickets):
    """Resources lost by one stoppage (rule 3): left before minus left after, same wickets."""
    before = stoppage.balls_before - stoppage.balls_bowled
    after = stoppage.balls_after - stoppage.balls_bowled
    return resource(before, stoppage.wickets_lost, max_wickets) - resource(after, stoppage.wickets_lost, max_wickets)


def innings_resources(start_balls, stoppages, max_wickets):
    """Resources available to an innings that was allotted `start_balls` at the start of the match."""
    available = resource(start_balls, 0, max_wickets)
    for stoppage in stoppages:
        available -= resource_lost(stoppage, max_wickets)
    return max(available, 0.0)


def par_score(team1_score, r1, r2, g50=None):
    """Team 2's par score (rule 5.6 without the +1), as a whole number of runs."""
    g50 = settings.DLS_G50 if g50 is None else g50
    if r1 <= 0:
        return team1_score
    if r2 < r1:
        value = team1_score * r2 / r1
    elif r2 == r1:
        value = team1_score
    else:
        value = team1_score + (r2 - r1) * g50 / 100
    return math.floor(value + 1e-9)  # "ignoring any figures after the decimal point"


def revised_target(team1_score, r1, r2, g50=None):
    return par_score(team1_score, r1, r2, g50) + 1


def minimum_overs_for_result(match_overs):
    """Overs Team 2 must face for a called-off match to have a result.

    ICC uses 20 of 50 overs (ODI) and 5 of 20 (T20). Shorter gully matches need a
    quarter of the innings (at least one over).
    """
    if match_overs <= 20:
        return max(1, math.ceil(match_overs / 4))
    return math.ceil(match_overs * 0.4)
