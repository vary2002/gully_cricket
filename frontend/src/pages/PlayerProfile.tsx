import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Star } from "lucide-react";
import api from "../services/api";
import type { PlayerStats } from "../types";
import { PublicNav } from "../components/layout/PublicNav";
import { PageLoader } from "../components/ui/Spinner";
import { TeamBadge } from "../components/ui/TeamBadge";
import { STAGE_LABEL } from "../lib/cricket";

interface MatchLine extends PlayerStats {
  match_id: string;
  match_number: number;
  stage: keyof typeof STAGE_LABEL;
  opponent: string;
  result: string;
  is_mom: boolean;
}

interface Profile {
  player: { id: string; name: string };
  team: { id: string; name: string };
  tournament: { id: string; name: string };
  totals: PlayerStats | null;
  matches: MatchLine[];
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-2xl font-display font-bold tabular-nums">{value}</p>
      <p className="text-xs text-ink-400 mt-1">{label}</p>
    </div>
  );
}

export default function PlayerProfile() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/players/${id}/stats/`).then((r) => setData(r.data)).catch(() => {}).finally(() => setLoading(false));
  }, [id]);

  if (loading) return <PageLoader />;
  if (!data) {
    return <div className="min-h-screen bg-ink-950 text-white"><PublicNav /><p className="p-16 text-center text-ink-400">Player not found.</p></div>;
  }
  const t = data.totals;

  return (
    <div className="min-h-screen bg-ink-950 text-white">
      <PublicNav />
      <main className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <header className="flex items-center gap-4">
          <TeamBadge name={data.player.name} size="lg" />
          <div>
            <h1 className="text-3xl font-display font-bold">{data.player.name}</h1>
            <p className="text-ink-400">
              {data.team.name} · <Link to={`/t/${data.tournament.id}`} className="hover:text-neon-cyan underline">{data.tournament.name}</Link>
            </p>
          </div>
        </header>

        {!t ? (
          <p className="glass rounded-2xl p-8 text-center text-ink-500">No matches played yet.</p>
        ) : (
          <>
            <section className="space-y-2">
              <h2 className="font-semibold text-ink-300">Batting</h2>
              <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                <Stat label="Runs" value={t.runs} />
                <Stat label="Innings" value={t.innings} />
                <Stat label="Highest" value={`${t.highest}${t.highest_not_out ? "*" : ""}`} />
                <Stat label="Average" value={t.average ?? "—"} />
                <Stat label="Strike rate" value={t.strike_rate} />
                <Stat label="4s / 6s" value={`${t.fours}/${t.sixes}`} />
              </div>
            </section>
            {t.bowl_balls > 0 && (
              <section className="space-y-2">
                <h2 className="font-semibold text-ink-300">Bowling</h2>
                <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                  <Stat label="Wickets" value={t.wickets} />
                  <Stat label="Overs" value={t.overs} />
                  <Stat label="Runs" value={t.runs_conceded} />
                  <Stat label="Best" value={t.best_bowling ?? "—"} />
                  <Stat label="Economy" value={t.economy ?? "—"} />
                  <Stat label="Dots" value={t.dots} />
                </div>
              </section>
            )}
            <section className="grid grid-cols-3 gap-2">
              <Stat label="Catches" value={t.catches} />
              <Stat label="Run outs / stumpings" value={t.run_outs + t.stumpings} />
              <Stat label="MVP points" value={t.points} />
            </section>

            <section className="space-y-2">
              <h2 className="font-semibold text-ink-300">Match by match</h2>
              <div className="glass rounded-2xl overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead>
                    <tr className="text-xs text-ink-500 border-b border-white/5">
                      <th className="text-left py-2.5 px-4">Match</th>
                      <th className="text-right py-2.5 px-2">Batting</th>
                      <th className="text-right py-2.5 px-2">Bowling</th>
                      <th className="text-right py-2.5 px-4">Catches</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.matches.map((m) => (
                      <tr key={m.match_id} className="border-b last:border-0 border-white/[.04]">
                        <td className="py-2.5 px-4 min-w-[180px]">
                          <Link to={`/m/${m.match_id}`} className="hover:text-neon-cyan">vs {m.opponent}</Link>
                          {m.is_mom && <Star className="inline w-3.5 h-3.5 ml-1.5 text-neon-amber" aria-label="Player of the match" />}
                          <div className="text-xs text-ink-500">Match {m.match_number} · {STAGE_LABEL[m.stage]}{m.result ? ` · ${m.result}` : ""}</div>
                        </td>
                        <td className="py-2.5 px-2 text-right">{m.innings ? `${m.runs} (${m.balls})` : "—"}</td>
                        <td className="py-2.5 px-2 text-right">{m.bowl_balls ? `${m.wickets}/${m.runs_conceded} (${m.overs})` : "—"}</td>
                        <td className="py-2.5 px-4 text-right">{m.catches || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
