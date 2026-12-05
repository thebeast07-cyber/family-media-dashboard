import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { login } from '../api';
import { APP_NAME, APP_TAGLINE } from '../brand';
import type { User } from '../types';
import { Logo } from './Logo';

interface LoginViewProps {
  onSuccess: (user: User) => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await login(username.trim(), password);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-5 py-10 safe-top safe-bottom">
      <div className="w-full max-w-xs">
        <div className="flex flex-col items-start">
          <Logo className="w-14 h-14 text-ink" />
          <h1 className="font-display text-4xl font-semibold text-ink mt-4 leading-none">{APP_NAME}</h1>
          <p className="text-sm text-muted mt-2">{APP_TAGLINE}</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-9 space-y-5">
          <div>
            <label htmlFor="username" className="block text-sm font-medium text-ink mb-1.5">
              Nama pengguna
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-card px-3 py-2.5 text-base text-ink focus:border-ink focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-ink mb-1.5">
              Kata sandi
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-line-strong bg-card px-3 py-2.5 text-base text-ink focus:border-ink focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-clay border-l-2 border-clay pl-3">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-md bg-ink px-4 py-3 text-base font-semibold text-paper hover:bg-ink/90 disabled:opacity-60"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Memeriksa…' : 'Masuk'}
          </button>
        </form>
      </div>
    </div>
  );
}
