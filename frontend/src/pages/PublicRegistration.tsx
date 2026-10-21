import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import api, { apiError } from "../services/api";
import type { Tournament } from "../types";
import { PublicNav } from "../components/layout/PublicNav";
import { PageLoader } from "../components/ui/Spinner";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";

export default function PublicRegistration() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [teamName, setTeamName] = useState("");
  const [players, setPlayers] = useState<string[]>(["", ""]);

  useEffect(() => {
    api.get(`/tournaments/${tournamentId}/`)
      .then((res) => setTournament(res.data))
      .catch(() => setTournament(null))
      .finally(() => setLoading(false));
  }, [tournamentId]);

  if (loading) return <PageLoader />;

  const shell = (body: React.ReactNode) => (
    <div className="min-h-screen bg-ink-950 text-white">
      <PublicNav />
      <main className="max-w-xl mx-auto px-4 py-10">{body}</main>
    </div>
  );

  if (!tournament) return shell(<p className="text-center text-ink-400">Tournament not found.</p>);

  const max = tournament.players_per_team;
  const spotsLeft = tournament.total_teams - tournament.team_count;
  const open = tournament.status === "SETUP" && tournament.registration_open && spotsLeft > 0;

  if (done) {
    return shell(
      <div className="glass rounded-3xl p-8 text-center space-y-4">
        <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
        <h1 className="text-2xl font-display font-bold">{done} is registered!</h1>
        <p className="text-ink-300">The organizer will publish the fixtures soon. Keep this page handy to follow the tournament.</p>
        <Link to={`/t/${tournament.id}`} className="inline-block bg-white text-ink-950 px-5 py-3 rounded-xl font-semibold">Go to the tournament page</Link>
      </div>
    );
  }

  if (!open) {
    return shell(
      <div className="glass rounded-3xl p-8 text-center space-y-4">
        <h1 className="text-2xl font-display font-bold">Registration is closed</h1>
        <p className="text-ink-300">
          {spotsLeft <= 0 ? `${tournament.name} is full.` : `${tournament.name} isn't taking new teams right now. Contact the organizer, ${tournament.organizer}.`}
        </p>
        <Link to={`/t/${tournament.id}`} className="inline-block bg-white/10 px-5 py-3 rounded-xl">View the tournament</Link>
      </div>
    );
  }

  const update = (i: number, v: string) => setPlayers((ps) => ps.map((p, j) => (j === i ? v : p)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const names = players.map((p) => p.trim()).filter(Boolean);
    if (names.length < 2) return toast.error("Add at least 2 players.");
    setSubmitting(true);
    try {
      const res = await api.post(`/tournaments/${tournamentId}/teams/public-register/`, { team_name: teamName, player_names: names });
      setDone(res.data.name);
    } catch (err) {
      toast.error(apiError(err, "Registration failed."));
    } finally {
      setSubmitting(false);
    }
  }

  return shell(
    <>
      <h1 className="text-3xl font-display font-bold">Register your team</h1>
      <p className="text-ink-300 mt-2">
        For <strong>{tournament.name}</strong> · {tournament.overs} overs a side · {spotsLeft} spot{spotsLeft === 1 ? "" : "s"} left
      </p>
      <form onSubmit={submit} className="mt-8 space-y-6">
        <Input label="Team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} required maxLength={100} placeholder="e.g. Street Warriors" />
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-ink-300 font-medium">Players</span>
            <span className="text-ink-500">{players.filter((p) => p.trim()).length}/{max} (min 2)</span>
          </div>
          {players.map((p, i) => (
            <div key={i} className="flex gap-2">
              <input value={p} onChange={(e) => update(i, e.target.value)} placeholder={`Player ${i + 1}${i === 0 ? " (captain)" : ""}`} maxLength={100}
                className="flex-1 min-w-0 bg-white/[.04] border border-white/10 rounded-xl px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-neon-cyan/40" />
              {players.length > 2 && (
                <button type="button" aria-label="Remove player" onClick={() => setPlayers((ps) => ps.filter((_, j) => j !== i))}
                  className="px-3 rounded-xl bg-white/5 text-rose-400 hover:bg-rose-500/10"><Trash2 className="w-4 h-4" /></button>
              )}
            </div>
          ))}
          {players.length < max && (
            <button type="button" onClick={() => setPlayers((ps) => [...ps, ""])}
              className="w-full h-12 rounded-xl border border-dashed border-white/15 text-ink-300 hover:text-white hover:border-white/30 flex items-center justify-center gap-2">
              <Plus className="w-4 h-4" /> Add player
            </button>
          )}
        </div>
        <Button type="submit" size="lg" loading={submitting} className="w-full">Register team</Button>
        <p className="text-xs text-ink-500 text-center">Each player's name is shown publicly on the scorecards.</p>
      </form>
    </>
  );
}
