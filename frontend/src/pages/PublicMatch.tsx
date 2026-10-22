import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { RefreshCw, Share2, Star, Trophy, Wifi, WifiOff } from "lucide-react";
import api from "../services/api";
import type { LiveState } from "../types";
import { PublicNav } from "../components/layout/PublicNav";
import { Badge } from "../components/ui/Badge";
import { PageLoader } from "../components/ui/Spinner";
import { TeamBadge } from "../components/ui/TeamBadge";
import { InningsScorecard } from "../components/match/Scorecard";
import {
  BALL_TONE_CLASS, LIVE_STATUSES, STAGE_LABEL, ballLabel, ballTone, chaseInfo, formatDateTime,
  isLegal, oversText, oversToBalls, playerMapOf, runRate,
} from "../lib/cricket";
import { buildCommentary, computeBatting, computeBowling } from "../lib/matchStats";
import { useLiveUpdates } from "../lib/live";
import { shareLink } from "../lib/share";

const TONE_TEXT: Record<string, string> = {
  six: "text-violet-300", four: "text-emerald-300", wicket: "text-rose-300", extra: "text-amber-200", dot: "text-ink-400", run: "text-white",
};

export default function PublicMatch() {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<LiveState | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<LiveState>(`/matches/${id}/live/`);
      setState(res.data);
      setUpdatedAt(new Date());
    } catch {
      /* keep the last good state */
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  const isLive = !!state && LIVE_STATUSES.has(state.match.status);
  const { connected } = useLiveUpdates("match", id, load, { fallbackMs: isLive ? 8000 : 60000 });
  const playerMap = useMemo(() => (state ? playerMapOf(state.teams) : {}), [state]);

  if (loading) return <PageLoader />;
  if (!state) {
    return (
      <div className="min-h-screen bg-ink-950 text-white">
        <PublicNav />
        <p className="text-center p-16 text-ink-400">Match not found. <Link to="/" className="text-neon-cyan underline">See live matches</Link></p>
      </div>
    );
  }

  const { match } = state;
  const teamMap = Object.fromEntries(state.teams.map((t) => [t.id, t]));
  const played = state.innings.filter((b) => b.balls.length > 0);
  const mainPlayed = played.filter((b) => !b.innings.super_over);
  const superOvers = played.filter((b) => b.innings.super_over);
  const active = state.innings.find((b) => b.innings.innings_number === state.active_innings);
  const inn = active?.innings;
  const chase = chaseInfo(inn, state.target, state.balls_allowed);
  const legal = active ? active.balls.filter(isLegal).length : 0;
  const overIdx = Math.floor(legal / 6);
  const thisOver = active ? active.balls.filter((b) => b.over_number === overIdx) : [];
  const lastOver = !thisOver.length && active ? active.balls.filter((b) => b.over_number === overIdx - 1) : [];
  const batters = active && inn
    ? computeBatting(active.balls, teamMap[inn.batting_team]?.players ?? [], playerMap, { striker: inn.striker, non_striker: inn.non_striker })
        .filter((b) => b.status === "batting")
    : [];
  const bowler = active && inn?.bowler ? computeBowling(active.balls, teamMap[inn.bowling_team]?.players ?? []).find((b) => b.id === inn.bowler) : null;
  const commentary = active ? buildCommentary(active.balls, playerMap) : played.length ? buildCommentary(played[played.length - 1].balls, playerMap) : [];
  const mom = match.mom_player ? playerMap[match.mom_player] : null;

  const scoreFor = (teamId: string) => state.innings.find((b) => b.innings.batting_team === teamId && b.balls.length > 0)?.innings;

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <PublicNav liveCount={isLive ? 1 : 0} />

      <div className="border-b border-white/5 bg-ink-900/60">
        <div className="max-w-5xl mx-auto px-4 py-2 flex items-center justify-between gap-3 text-sm">
          <Link to={`/t/${match.tournament}`} className="text-ink-300 hover:text-white truncate">{state.tournament.name}</Link>
          <div className="flex items-center gap-2 shrink-0">
            {isLive && (
              <span className={`flex items-center gap-1 text-xs ${connected ? "text-emerald-400" : "text-amber-400"}`}>
                {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {connected ? "Live" : "Reconnecting"}
              </span>
            )}
            {updatedAt && <span className="text-xs text-ink-500 hidden sm:inline">Updated {updatedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>}
            <button onClick={load} aria-label="Refresh" className="p-2 rounded-lg hover:bg-white/5"><RefreshCw className="w-4 h-4" /></button>
            <button onClick={() => shareLink(`${match.team1_name} vs ${match.team2_name}`)} aria-label="Share" className="p-2 rounded-lg hover:bg-white/5">
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        {/* Scoreboard */}
        <section className={`rounded-3xl p-5 md:p-8 border ${isLive ? "border-live/30 mesh-live" : "border-white/5 glass"}`}>
          <div className="flex items-center justify-between text-sm text-ink-400 mb-5">
            <span>Match {match.match_number} · {STAGE_LABEL[match.stage]} · {oversText(match.effective_overs)}</span>
            <Badge status={match.status} />
          </div>
          <div className="space-y-3">
            {[match.team1, match.team2].map((tid) => {
              const s = scoreFor(tid);
              const batting = inn?.batting_team === tid && isLive;
              return (
                <div key={tid} className={`flex items-center gap-3 ${match.winner && match.winner !== tid ? "opacity-60" : ""}`}>
                  <TeamBadge name={teamMap[tid]?.name} size="md" />
                  <p className="flex-1 min-w-0 font-display font-bold text-xl truncate">
                    {teamMap[tid]?.name}
                    {batting && <span className="ml-2 align-middle inline-block w-2 h-2 rounded-full bg-live animate-pulse" aria-label="batting" />}
                    {match.winner === tid && <Trophy className="inline w-5 h-5 ml-2 text-neon-amber" />}
                  </p>
                  {s ? (
                    <p className="tabular-nums text-right">
                      <span className="text-3xl font-display font-bold">{s.total_runs}/{s.total_wickets}</span>
                      <span className="block text-xs text-ink-400">{s.total_overs} ov</span>
                    </p>
                  ) : <span className="text-ink-600">Yet to bat</span>}
                </div>
              );
            })}
          </div>

          <div className="mt-5 pt-4 border-t border-white/10 text-center">
            {match.result_summary ? (
              <p className="text-lg font-semibold text-emerald-300">{match.result_summary}</p>
            ) : chase ? (
              <p className="text-lg font-semibold text-neon-amber">
                {teamMap[inn!.batting_team]?.name} need {chase.need} from {chase.ballsLeft} ball{chase.ballsLeft === 1 ? "" : "s"}
                {state.dls?.target && !inn!.super_over ? " (DLS)" : ""}
              </p>
            ) : match.status === "INNINGS_BREAK" && state.target ? (
              <p className="text-lg font-semibold">Innings break — target {state.target}</p>
            ) : match.status === "TOSS" ? (
              <p className="text-ink-300">{teamMap[match.toss_winner!]?.name} won the toss and chose to {match.toss_decision === "BAT" ? "bat" : "bowl"}. Starting soon.</p>
            ) : match.status === "SCHEDULED" ? (
              <p className="text-ink-300">{[formatDateTime(match.scheduled_at) ?? "Not started yet", match.venue].filter(Boolean).join(" · ")}</p>
            ) : null}
            {isLive && inn && match.status === "IN_PROGRESS" && (
              <p className="text-sm text-ink-400 mt-1 tabular-nums">
                Run rate {runRate(inn.total_runs, oversToBalls(inn.total_overs))}{chase ? ` · required ${chase.rrr}` : ""}
                {state.dls?.par_now != null && !inn.super_over ? ` · DLS par now ${state.dls.par_now}` : ""}
                {active?.free_hit_next && <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-400 text-ink-950 font-bold">FREE HIT</span>}
              </p>
            )}
          </div>
        </section>

        {match.super_overs && match.super_overs.length > 0 && (
          <section className="rounded-2xl border border-neon-amber/30 bg-neon-amber/[.06] p-4 space-y-1">
            <p className="text-xs uppercase tracking-wider text-neon-amber">Super over</p>
            {match.super_overs.map((so) => (
              <p key={so.id} className="tabular-nums">
                {match.super_overs!.length > 1 && <span className="text-ink-400">#{so.round} · </span>}
                {teamMap[match.team1]?.name} <strong>{so.team1_runs}</strong> – <strong>{so.team2_runs}</strong> {teamMap[match.team2]?.name}
              </p>
            ))}
          </section>
        )}

        {mom && (
          <Link to={`/p/${mom.id}`} className="glass rounded-2xl p-4 flex items-center gap-3 hover:border-white/20">
            <Star className="w-6 h-6 text-neon-amber" />
            <span><span className="text-sm text-ink-400 block">Player of the match</span><span className="font-semibold">{mom.name}</span></span>
          </Link>
        )}

        {/* Live strip */}
        {isLive && active && match.status === "IN_PROGRESS" && (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="glass rounded-2xl p-4 space-y-2">
              <p className="text-xs text-ink-500">At the crease</p>
              {batters.length === 0 && <p className="text-ink-500 text-sm">Waiting for the next batter…</p>}
              {batters.map((b) => (
                <div key={b.id} className="flex justify-between tabular-nums">
                  <span className={b.onStrike ? "text-neon-cyan font-semibold" : ""}>{b.name}{b.onStrike ? " *" : ""}</span>
                  <span><strong>{b.runs}</strong> <span className="text-ink-400">({b.balls})</span></span>
                </div>
              ))}
              {bowler && (
                <div className="flex justify-between tabular-nums pt-2 border-t border-white/5">
                  <span className="text-rose-300">{bowler.name}</span>
                  <span className="text-ink-300">{bowler.oversText}-{bowler.maidens}-{bowler.runs}-{bowler.wickets}</span>
                </div>
              )}
            </div>
            <div className="glass rounded-2xl p-4">
              <p className="text-xs text-ink-500 mb-2">{thisOver.length ? `Over ${overIdx + 1}` : lastOver.length ? `Over ${overIdx} (complete)` : "This over"}</p>
              <div className="flex flex-wrap gap-2">
                {(thisOver.length ? thisOver : lastOver).map((b) => (
                  <span key={b.id} className={`min-w-10 h-10 px-2 rounded-full flex items-center justify-center text-sm font-bold ${BALL_TONE_CLASS[ballTone(b)]}`}>{ballLabel(b)}</span>
                ))}
                {!thisOver.length && !lastOver.length && <span className="text-ink-500 text-sm">First ball coming up</span>}
              </div>
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
          <div className="space-y-4">
            {played.length === 0 ? (
              <p className="glass rounded-2xl p-8 text-center text-ink-500">The scorecard appears after the first ball.</p>
            ) : (
              [...superOvers, ...[...mainPlayed].reverse()].map((b) => (
                <InningsScorecard key={b.innings.id} bundle={b} teamMap={teamMap} playerMap={playerMap} live={isLive} />
              ))
            )}
          </div>
          <aside className="space-y-4">
            {commentary.length > 0 && (
              <div className="glass rounded-2xl overflow-hidden">
                <p className="px-4 py-3 border-b border-white/5 font-semibold">Ball by ball</p>
                <ul className="divide-y divide-white/[.04]">
                  {commentary.map((c) => (
                    <li key={c.id} className="px-4 py-2.5 text-sm flex gap-3">
                      <span className="w-9 text-xs text-ink-500 tabular-nums pt-0.5">{c.position}</span>
                      <span className="min-w-0">
                        <span className="text-ink-400">{c.bowler} to {c.striker}: </span>
                        <span className={`font-semibold ${TONE_TEXT[c.tone]}`}>{c.title}</span>
                        {c.desc && <span className="text-ink-400"> {c.desc}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {state.teams.map((t) => (
              <div key={t.id} className="glass rounded-2xl p-4">
                <p className="text-sm font-semibold mb-2">{t.name}</p>
                <div className="flex flex-wrap gap-1.5">
                  {t.players.map((p) => (
                    <Link key={p.id} to={`/p/${p.id}`} className="text-xs bg-white/5 hover:bg-white/10 px-2.5 py-1 rounded-lg">{p.name}</Link>
                  ))}
                </div>
              </div>
            ))}
          </aside>
        </div>
      </main>
    </div>
  );
}
