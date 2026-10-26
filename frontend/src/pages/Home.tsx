import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, Radio, Search, Smartphone, Trophy, Users, X } from "lucide-react";
import api from "../services/api";
import type { Match, Tournament } from "../types";
import { PublicNav } from "../components/layout/PublicNav";
import { Badge } from "../components/ui/Badge";
import { MatchListItem } from "../components/tournament/MatchListItem";

interface Feed {
  live: Match[];
  upcoming: Match[];
  recent: Match[];
}

function MatchGrid({ title, matches, id }: { title: string; matches: Match[]; id?: string }) {
  if (!matches.length) return null;
  return (
    <section id={id} className="space-y-3 scroll-mt-20">
      <h2 className="font-display font-semibold text-xl">{title}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {matches.map((m) => (
          <div key={m.id} className="space-y-1">
            <Link to={`/t/${m.tournament}`} className="text-xs text-ink-500 hover:text-neon-cyan">{m.tournament_name}</Link>
            <MatchListItem match={m} to={`/m/${m.id}`} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Tournaments matching the search box (by name or tournament ID); null while the box is empty. */
function useTournamentSearch(query: string) {
  const [results, setResults] = useState<Tournament[] | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const ticket = ++latest.current;
    if (!q) {
      setResults(null);
      return;
    }
    // Wait for a pause in typing; answers to older searches are ignored.
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.get<Tournament[]>("/tournaments/", { params: { search: q } });
        if (ticket === latest.current) setResults(res.data);
      } catch {
        if (ticket === latest.current) setResults([]);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  return results;
}

export default function Home() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const results = useTournamentSearch(query);
  const searching = query.trim() !== "";

  const load = useCallback(async () => {
    try {
      const [f, t] = await Promise.all([api.get<Feed>("/matches/feed/"), api.get<Tournament[]>("/tournaments/")]);
      setFeed(f.data);
      setTournaments(t.data);
    } catch {
      /* the page still renders without data */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), 20000);
    return () => window.clearInterval(timer);
  }, [load]);

  const active = tournaments.filter((t) => t.status !== "COMPLETED");
  const finished = tournaments.filter((t) => t.status === "COMPLETED");
  const nothing = !loading && !feed?.live.length && !feed?.recent.length && !tournaments.length;

  return (
    <div className="min-h-screen bg-ink-950 text-white flex flex-col">
      <PublicNav liveCount={feed?.live.length ?? 0} />

      <header className="mesh-hero border-b border-white/5">
        <div className="max-w-6xl mx-auto px-4 py-14 md:py-20">
          <h1 className="font-display font-bold text-4xl md:text-6xl leading-tight max-w-3xl">
            Live scores for your cricket tournament.
          </h1>
          <p className="text-ink-300 text-lg mt-5 max-w-2xl">
            Organizers score ball-by-ball from a phone. Players and fans follow every run, the points table and the
            leaderboards live — no app or account needed to watch.
          </p>
          <div className="flex flex-wrap gap-3 mt-8">
            <Link to="/register" className="bg-white text-ink-950 font-semibold px-6 py-3.5 rounded-xl hover:bg-neon-cyan transition">
              Organize a tournament
            </Link>
            <a href="#live" className="bg-white/5 border border-white/10 px-6 py-3.5 rounded-xl hover:bg-white/10 transition flex items-center gap-2">
              <Radio className="w-4 h-4 text-live" /> Watch live matches
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-10 space-y-12">
        <div className="relative">
          <Search className="w-5 h-5 text-ink-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
            placeholder="Search your live tournament by name or ID"
            aria-label="Search your live tournament by name or tournament ID"
            enterKeyHint="search"
            className="w-full bg-white/[.04] border border-white/[.10] rounded-2xl pl-12 pr-12 py-4 text-base text-white placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-neon-cyan/40 focus:border-neon-cyan/40 transition [&::-webkit-search-cancel-button]:hidden"
          />
          {searching && (
            <button onClick={() => setQuery("")} aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-ink-400 hover:text-white hover:bg-white/5">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {searching && (
          <section className="space-y-3" aria-live="polite">
            {results === null ? (
              <div className="h-24 rounded-2xl bg-white/5 animate-pulse" />
            ) : results.length ? (
              <>
                <h2 className="font-display font-semibold text-xl">
                  {results.length} {results.length === 1 ? "tournament" : "tournaments"} found
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {results.map((t) => <TournamentCard key={t.id} t={t} />)}
                </div>
              </>
            ) : (
              <div className="glass rounded-2xl p-10 text-center">
                <Search className="w-10 h-10 text-ink-600 mx-auto mb-4" />
                <p className="text-lg font-semibold">No tournaments matching your search</p>
                <p className="text-ink-400 mt-1">Check the spelling, or ask the organizer for the 6-character tournament ID.</p>
              </div>
            )}
          </section>
        )}

        {!searching && loading && <div className="h-40 rounded-2xl bg-white/5 animate-pulse" />}

        {!searching && feed && (
          <>
            <div id="live" className="scroll-mt-20">
              {feed.live.length ? (
                <MatchGrid title="Live now" matches={feed.live} />
              ) : !loading && (
                <div className="glass rounded-2xl p-6 text-ink-400">No matches are live right now.</div>
              )}
            </div>
            <MatchGrid title="Coming up" matches={feed.upcoming} />
            <MatchGrid title="Latest results" matches={feed.recent} />
          </>
        )}

        {!searching && active.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display font-semibold text-xl">Tournaments</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {active.map((t) => <TournamentCard key={t.id} t={t} />)}
            </div>
          </section>
        )}
        {!searching && finished.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display font-semibold text-xl text-ink-300">Finished tournaments</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {finished.map((t) => <TournamentCard key={t.id} t={t} />)}
            </div>
          </section>
        )}

        {!searching && nothing && (
          <div className="glass rounded-2xl p-10 text-center">
            <Trophy className="w-10 h-10 text-ink-600 mx-auto mb-4" />
            <p className="text-lg font-semibold">No tournaments yet</p>
            <p className="text-ink-400 mt-1">Be the first — it takes a minute to set one up.</p>
          </div>
        )}

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
          {[
            { icon: <Users className="w-6 h-6 text-neon-cyan" />, title: "1. Set up", body: "Create a tournament, add teams or share a sign-up link with captains. Fixtures are generated for you." },
            { icon: <Smartphone className="w-6 h-6 text-neon-cyan" />, title: "2. Score from your phone", body: "Tap runs, extras and wickets. Undo mistakes. Add a second scorer for parallel matches." },
            { icon: <ClipboardList className="w-6 h-6 text-neon-cyan" />, title: "3. Everything else is automatic", body: "Points table with NRR, semi-finals and final, player stats, player of the match and an Excel export." },
          ].map((s) => (
            <div key={s.title} className="glass rounded-2xl p-5">
              {s.icon}
              <h3 className="font-semibold mt-3">{s.title}</h3>
              <p className="text-sm text-ink-400 mt-1">{s.body}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-white/5 py-8 px-4 text-center text-sm text-ink-500">
        Gully Cricket · <Link to="/register" className="hover:text-white">Organize a tournament</Link> · <Link to="/login" className="hover:text-white">Organizer log in</Link>
      </footer>
    </div>
  );
}

function TournamentCard({ t }: { t: Tournament }) {
  return (
    <Link to={`/t/${t.id}`} className="glass rounded-2xl p-4 hover:border-white/20 transition block">
      <div className="flex justify-between items-start gap-2">
        <p className="font-semibold text-white leading-tight">{t.name}</p>
        <Badge status={t.status} />
      </div>
      <p className="text-sm text-ink-400 mt-2">
        {t.team_count} teams · {t.overs} overs · by {t.organizer} · ID <span className="font-mono text-ink-300">{t.code}</span>
      </p>
      {t.status === "SETUP" && t.registration_open && (
        <p className="text-sm text-neon-cyan mt-2">Team registration is open →</p>
      )}
    </Link>
  );
}
