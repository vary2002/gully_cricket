import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Settings2, Share2, Star, Trophy, UserPlus } from "lucide-react";
import api from "../services/api";
import type { Match, Pool, PoolStandings, Team, Tournament, TournamentStats } from "../types";
import { PublicNav } from "../components/layout/PublicNav";
import { Badge } from "../components/ui/Badge";
import { PageLoader } from "../components/ui/Spinner";
import { TeamBadge } from "../components/ui/TeamBadge";
import { MatchListItem } from "../components/tournament/MatchListItem";
import { StandingsTable } from "../components/tournament/StandingsTable";
import { Bracket } from "../components/tournament/Bracket";
import { Leaderboards } from "../components/tournament/Leaderboards";
import { DONE_STATUSES, LIVE_STATUSES, qualifiersPerPool } from "../lib/cricket";
import { useLiveUpdates } from "../lib/live";
import { shareLink } from "../lib/share";

type Tab = "matches" | "table" | "knockouts" | "stats" | "teams";
const TABS: Tab[] = ["matches", "table", "knockouts", "stats", "teams"];

export default function PublicTournament() {
  const { id } = useParams<{ id: string }>();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [pools, setPools] = useState<Pool[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [standings, setStandings] = useState<PoolStandings[]>([]);
  const [stats, setStats] = useState<TournamentStats | null>(null);
  const [loading, setLoading] = useState(true);
  // The open tab lives in the URL (?tab=…) so a reload or resume lands on the same tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = TABS.includes(searchParams.get("tab") as Tab) ? (searchParams.get("tab") as Tab) : "matches";
  const setTab = (t: Tab) => setSearchParams({ tab: t }, { replace: true });

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [t, tm, p, m, s, st] = await Promise.all([
        api.get(`/tournaments/${id}/`),
        api.get(`/tournaments/${id}/teams/`),
        api.get(`/tournaments/${id}/pools/`),
        api.get(`/tournaments/${id}/matches/`),
        api.get(`/tournaments/${id}/standings/`),
        api.get(`/tournaments/${id}/stats/`),
      ]);
      setTournament(t.data);
      setTeams(tm.data);
      setPools(p.data);
      setMatches(m.data);
      setStandings(s.data);
      setStats(st.data);
    } catch {
      /* handled by the not-found state */
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useLiveUpdates("tournament", id, load, { fallbackMs: 30000 });

  const poolName = useMemo(() => Object.fromEntries(pools.map((p) => [p.id, p.name])), [pools]);

  if (loading) return <PageLoader />;
  if (!tournament) {
    return (
      <div className="min-h-screen bg-ink-950 text-white">
        <PublicNav />
        <p className="text-center p-16 text-ink-400">This tournament doesn't exist or was removed. <Link to="/" className="text-neon-cyan underline">See all tournaments</Link></p>
      </div>
    );
  }

  const live = matches.filter((m) => LIVE_STATUSES.has(m.status));
  const upcoming = matches.filter((m) => m.status === "SCHEDULED").sort((a, b) => a.match_number - b.match_number);
  const results = matches.filter((m) => DONE_STATUSES.has(m.status)).sort((a, b) => b.match_number - a.match_number);
  const final = matches.find((m) => m.stage === "FINAL");
  const champion = final?.winner ? teams.find((t) => t.id === final.winner) : null;
  const mot = tournament.mot_player ? teams.flatMap((t) => t.players).find((p) => p.id === tournament.mot_player) : null;

  const section = (title: string, list: Match[]) =>
    list.length > 0 && (
      <div className="space-y-3">
        <h2 className="font-display font-semibold text-lg">{title}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {list.map((m) => <MatchListItem key={m.id} match={m} to={`/m/${m.id}`} poolName={tournament.pool_count === 1 ? "League" : m.pool ? poolName[m.pool] : undefined} />)}
        </div>
      </div>
    );

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <PublicNav liveCount={live.length} />
      <header className="border-b border-white/5 mesh-hero">
        <div className="max-w-6xl mx-auto px-4 py-8 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <Badge status={tournament.status} />
            <div className="flex items-center gap-2">
              {(tournament.is_owner || tournament.can_score) && (
                <Link to={`/tournaments/${tournament.id}`} className="flex items-center gap-2 text-sm text-ink-300 hover:text-white px-3 py-2 rounded-lg bg-white/5">
                  <Settings2 className="w-4 h-4" /> Manage
                </Link>
              )}
              <button onClick={() => shareLink(tournament.name)} className="flex items-center gap-2 text-sm text-ink-300 hover:text-white px-3 py-2 rounded-lg bg-white/5">
                <Share2 className="w-4 h-4" /> Share
              </button>
            </div>
          </div>
          <h1 className="text-3xl md:text-5xl font-display font-bold">{tournament.name}</h1>
          <p className="text-ink-300">
            {tournament.team_count} teams · {tournament.overs} overs a side ·{" "}
            {tournament.pool_count === 1 ? "league + semi-finals" : `${tournament.pool_count} pools + semi-finals`} · organized by {tournament.organizer} ·{" "}
            <span className="whitespace-nowrap">ID <span className="font-mono text-white">{tournament.code}</span></span>
          </p>
          {(champion || mot) && (
            <div className="flex flex-wrap gap-3">
              {champion && (
                <div className="flex items-center gap-3 rounded-2xl bg-neon-amber/10 border border-neon-amber/30 px-4 py-3">
                  <Trophy className="w-6 h-6 text-neon-amber" />
                  <div><p className="text-xs text-neon-amber">Champions</p><p className="font-bold">{champion.name}</p></div>
                </div>
              )}
              {mot && (
                <Link to={`/p/${mot.id}`} className="flex items-center gap-3 rounded-2xl bg-white/5 border border-white/10 px-4 py-3">
                  <Star className="w-6 h-6 text-neon-amber" />
                  <div><p className="text-xs text-ink-400">Player of the tournament</p><p className="font-bold">{mot.name}</p></div>
                </Link>
              )}
            </div>
          )}
          {tournament.status === "SETUP" && tournament.registration_open && (
            <Link to={`/tournaments/${tournament.id}/register`}
              className="inline-flex items-center gap-2 bg-neon-cyan text-ink-950 font-semibold px-5 py-3 rounded-xl">
              <UserPlus className="w-5 h-5" /> Register your team ({tournament.total_teams - tournament.team_count} spots left)
            </Link>
          )}
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4">
        <div className="flex gap-1 overflow-x-auto no-scrollbar border-b border-white/5" role="tablist">
          {([
            ["matches", "Matches"], ["table", "Points table"], ["knockouts", "Knockouts"], ["stats", "Player stats"], ["teams", "Teams"],
          ] as [Tab, string][]).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`shrink-0 px-4 py-3 text-sm font-medium border-b-2 transition ${tab === key ? "border-neon-cyan text-white" : "border-transparent text-ink-400 hover:text-white"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-8">
        {tab === "matches" && (
          matches.length === 0 ? (
            <p className="text-center text-ink-500 py-10">Fixtures will appear here once the organizer generates them.</p>
          ) : (
            <>
              {section("Live now", live)}
              {section("Upcoming", upcoming)}
              {section("Results", results)}
            </>
          )
        )}
        {tab === "table" && <StandingsTable pools={standings} qualify={qualifiersPerPool(tournament.pool_count)} />}
        {tab === "knockouts" && <Bracket matches={matches} linkTo={(m) => `/m/${m.id}`} />}
        {tab === "stats" && <Leaderboards stats={stats} />}
        {tab === "teams" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {teams.map((t) => (
              <div key={t.id} className="glass rounded-2xl p-4">
                <div className="flex items-center gap-3 mb-3">
                  <TeamBadge name={t.name} size="sm" />
                  <div>
                    <p className="font-semibold">{t.name}</p>
                    {t.pool && <p className="text-xs text-ink-500">{poolName[t.pool]}</p>}
                  </div>
                </div>
                <ul className="flex flex-wrap gap-1.5">
                  {t.players.map((p) => (
                    <li key={p.id}><Link to={`/p/${p.id}`} className="text-sm bg-white/5 hover:bg-white/10 px-2.5 py-1 rounded-lg inline-block">{p.name}</Link></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
