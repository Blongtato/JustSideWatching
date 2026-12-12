import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Misc';
import { useAuth } from '@/hooks/useAuth';
import { Logo } from '@/layouts/AppLayout';
import { ApiError, mediaUrl } from '@/services/api';

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen grid place-items-center px-4 py-12 overflow-hidden">
      <img src={mediaUrl('/api/v1/art/backdrop/nexus-auth?hue=262')} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" />
      <div className="absolute inset-0 bg-gradient-to-b from-bg/70 via-bg/85 to-bg" />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex justify-center"><Logo /></div>
        <div className="rounded-2xl border border-line bg-surface/90 p-7 shadow-2xl backdrop-blur">
          <h1 className="text-2xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/');

export function LoginPage() {
  const { login, user } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  if (user) return <Navigate to={safeNext(params.get('next'))} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await login({ identifier, password });
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };
  return (
    <Shell title="Welcome back" subtitle="Sign in to keep watching where you left off.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Username or email"><input name="identifier" autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} className="w-full" /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="w-full" /></Field>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <Button type="submit" loading={loading} className="w-full" size="lg">Sign in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">New to Just Side Watching? <Link to="/register" className="text-accent hover:underline">Create an account</Link></p>
      <p className="mt-3 text-center text-xs text-muted/80">Demo: <code>alex</code> / <code>NexusDemo123</code></p>
    </Shell>
  );
}

export function RegisterPage() {
  const { register, user } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: '', email: '', password: '', displayName: '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  if (user) return <Navigate to="/" replace />;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await register({ ...form, displayName: form.displayName || undefined });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'ERROR', 'Registration failed'));
    } finally {
      setLoading(false);
    }
  };
  return (
    <Shell title="Create your account" subtitle="Track what you watch, follow friends and stream the demo library.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Username" error={error?.fieldError('username')} hint="3–24 letters, numbers or underscores"><input name="username" autoComplete="username" required value={form.username} onChange={set('username')} className="w-full" /></Field>
        <Field label="Display name (optional)" error={error?.fieldError('displayName')}><input name="displayName" value={form.displayName} onChange={set('displayName')} className="w-full" /></Field>
        <Field label="Email" error={error?.fieldError('email')}><input name="email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} className="w-full" /></Field>
        <Field label="Password" error={error?.fieldError('password')} hint="At least 8 characters with a letter and a number"><input name="password" type="password" autoComplete="new-password" required value={form.password} onChange={set('password')} className="w-full" /></Field>
        {error && !error.details && <p role="alert" className="text-sm text-danger">{error.message}</p>}
        <Button type="submit" loading={loading} className="w-full" size="lg">Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">Already have an account? <Link to="/login" className="text-accent hover:underline">Sign in</Link></p>
    </Shell>
  );
}
